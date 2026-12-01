import { mkdtemp, rm, writeFile } from "node:fs/promises"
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

it("charges no usage on an empty hour", async () => {
  const file = join(dir, "empty.jsonl")
  await writeFile(file, "")
  expect(await generateRecap(file)).toEqual({ text: "No recorded progress in the past hour.", partial: false })
  expect(runManagedCommand).not.toHaveBeenCalled()
})
