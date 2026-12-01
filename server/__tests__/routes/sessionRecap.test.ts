import { access, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { generateRecap, recapEvidence } from "../../agents/activityRecap"
import { runManagedCommand } from "../../lib/managedCommand"

vi.mock("../../lib/managedCommand", () => ({ runManagedCommand: vi.fn() }))
let dir: string
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), "recap-test-")); vi.clearAllMocks() })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

it("samples the past hour, drops raw commands, tool output, prompts and large image records", async () => {
  const now = Date.now()
  const record = (ago: number, type: string, payload: object) => JSON.stringify({ timestamp: new Date(now - ago).toISOString(), type, payload })
  const file = join(dir, "session.jsonl")
  await writeFile(file, [
    record(3_600_001, "event_msg", { type: "agent_message", message: "old" }),
    record(20_000, "response_item", { type: "message", role: "user", content: [{ type: "text", text: "private" }] }),
    record(19_000, "response_item", { type: "input_image", image: "x".repeat(150_000) }),
    record(18_000, "response_item", { type: "function_call", name: "exec_command", arguments: JSON.stringify({ cmd: "cargo test private" }) }),
    record(17_000, "response_item", { type: "function_call_output", output: "Process exited with code 1\nprivate" }),
    record(16_000, "event_msg", { type: "agent_message", message: "The export check needs a rerun." }),
    record(-5_000, "event_msg", { type: "agent_message", message: "future" }),
  ].join("\n"))
  const result = await recapEvidence(file, now)
  expect(result).toEqual({ partial: false, activity: [{ minutesAgo: 5, errors: 1, tools: { "Ran automated tests": 1 }, updates: ["The export check needs a rerun."] }] })
  expect(runManagedCommand).not.toHaveBeenCalled()
})

it("runs a one-shot CLI away from the chat and removes the private answer after reading it", async () => {
  const file = join(dir, "current.jsonl")
  await writeFile(file, JSON.stringify({ timestamp: new Date().toISOString(), type: "event_msg", payload: { type: "agent_message", message: "Calendar checks passed." } }))
  let scratch = ""
  vi.mocked(runManagedCommand).mockImplementationOnce(async options => {
    scratch = options.cwd
    expect(scratch).not.toBe(dir)
    expect(options.input).toContain("Calendar checks passed.")
    expect(options.env).toEqual({ OPENAI_API_KEY: undefined, CODEX_API_KEY: undefined })
    expect(options.args.join(" ")).toContain("--ephemeral")
    await writeFile(join(scratch, "answer.txt"), "The calendar checks passed.")
    return 0
  })
  expect(await generateRecap(file)).toEqual({ text: "The calendar checks passed.", partial: false })
  await expect(access(scratch)).rejects.toMatchObject({ code: "ENOENT" })
})

it("keeps the time window exact at its start and end", async () => {
  const now = Date.now()
  const file = join(dir, "calendar.jsonl")
  await writeFile(file, [15, 16, 200, 300].map(minutes => JSON.stringify({
    timestamp: new Date(now - minutes * 60_000).toISOString(), type: "event_msg",
    payload: { type: "agent_message", message: `Update ${minutes}` },
  })).join("\n"))
  const updates = async (period: 15 | 240) => (await recapEvidence(file, now, period)).activity.flatMap(bucket => bucket.updates)
  expect(await updates(15)).toEqual(["Update 15"])
  expect(await updates(240)).toEqual(["Update 200", "Update 15", "Update 16"])
})

it("charges no usage on an empty hour", async () => {
  const file = join(dir, "empty.jsonl")
  await writeFile(file, "")
  expect(await generateRecap(file)).toEqual({ text: "No recorded progress in the past hour.", partial: false })
  expect(runManagedCommand).not.toHaveBeenCalled()
})
