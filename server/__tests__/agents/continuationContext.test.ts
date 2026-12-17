// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { zstdCompressSync } from "node:zlib"
import { continuationContext, historyBudget } from "../../agents/continuationContext"
import { renderComposerMessage, withConversationHistory } from "../../../shared/session/composerContext"

const prompt = (content: string) => ({ type: "user", message: { role: "user", content } })
const codex = (role: string, text: string) => ({
  type: "response_item", payload: { type: "message", role, content: [{ type: role === "user" ? "input_text" : "output_text", text }] },
})
const dirs: string[] = []
async function excerpt(rows: unknown[], budget = 8192, compressed = false) {
  const dir = await mkdtemp(join(tmpdir(), "cogpit-context-"))
  dirs.push(dir)
  const file = join(dir, compressed ? "archive.jsonl.zst" : "chat.jsonl")
  const data = rows.map(row => typeof row === "string" ? row : JSON.stringify(row)).join("\n")
  await writeFile(file, compressed ? zstdCompressSync(Buffer.from(data)) : data)
  return continuationContext(file, budget, async () => true)
}
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }) })

describe("recent text for a connection switch", () => {
  it("uses only the latest window, drops tool and internal records and handles both Codex echo orders", async () => {
    const rows = [
      codex("user", "old"), { type: "compacted", payload: { message: "We chose A" } },
      codex("user", "<environment_context>private"), codex("developer", "private"),
      codex("user", "Go"), { type: "event_msg", payload: { type: "user_message", message: "Go" } },
      { type: "response_item", payload: { type: "function_call_output", output: "private" } },
      { type: "event_msg", payload: { type: "agent_message", message: "Done" } }, codex("assistant", "Done"),
      codex("user", "Again"), codex("user", "Again"), '{"unfinished":',
    ]
    const expected = "Summary\nWe chose A\n\nUser\nGo\n\nAssistant\nDone\n\nUser\nAgain\n\nUser\nAgain"
    expect(await excerpt(rows)).toBe(expected)
    expect(await excerpt(rows, 8192, true)).toBe(expected)
  })

  it("preserves a visible summary and ignores old attachments, thoughts and tool results", async () => {
    expect(await excerpt([
      prompt("outdated"), { type: "system", subtype: "compact_boundary" },
      { ...prompt("Keep B"), isCompactSummary: true, isMeta: true },
      { ...prompt("private"), isMeta: true },
      { type: "user", message: { role: "user", content: [
        { type: "tool_result", content: "private" }, { type: "image", source: { data: "private" } }, { type: "text", text: "Next" },
      ] } },
      { type: "assistant", message: { role: "assistant", content: [
        { type: "thinking", thinking: "private" }, { type: "text", text: "OK" },
      ] } },
    ])).toBe("Summary\nKeep B\n\nUser\nNext\n\nAssistant\nOK")
  })

  it("flattens an earlier switch once and strips the prior composer attachments", async () => {
    const message = renderComposerMessage({ text: "Next", context: [{ id: "ctx-file0001", kind: "file", path: "A", text: "private" }] })
    const text = withConversationHistory("User\nBefore", message)
    expect(await excerpt([prompt("older"), prompt(text), { type: "assistant.message", data: { content: "After" } }]))
      .toBe("User\nBefore\n\nUser\nNext\n\nAssistant\nAfter")
  })

  it("keeps a valid UTF-8 suffix after a large record and limits the new model's input", async () => {
    const text = "😀ёж".repeat(300)
    const result = await excerpt([prompt("old"), { output: "a".repeat(3_000_000) }, prompt(text)], 513)
    expect(text.endsWith(result)).toBe(true)
    expect(Buffer.byteLength(result)).toBeGreaterThan(509)
    expect(Buffer.byteLength(result)).toBeLessThanOrEqual(513)
    expect(historyBudget("😀", 8000)).toBe(5996)
    expect(historyBudget("hello", 2_000_000)).toBe(128 * 1024)
    expect(historyBudget("x".repeat(10_000), 8000)).toBe(0)
  })

  it("finds the question behind tens of megabytes of tool output", async () => {
    const bulk = { type: "response_item", payload: { type: "function_call_output", output: "private".repeat(150_000) } }
    const rows = [prompt("Question"), ...Array(20).fill(bulk), codex("assistant", "Done")]
    expect(await excerpt(rows)).toBe("User\nQuestion\n\nAssistant\nDone")
  })

  it("includes only visible text from a native replacement history", async () => {
    const visible = codex("user", "current").payload
    const hidden = codex("developer", "private").payload
    expect(await excerpt([prompt("old"), { type: "compacted", payload: { message: "", replacement_history: [hidden, visible] } }]))
      .toBe("Summary\ncurrent")
  })

  it("never looks behind a compaction when its summary is opaque", async () => {
    expect(await excerpt([prompt("old"), { type: "compacted", payload: { message: "", replacement_history: [] } }])).toBe("")
  })
})
