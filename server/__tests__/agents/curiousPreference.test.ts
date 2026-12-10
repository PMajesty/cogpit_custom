// @vitest-environment node
import { expect, it, vi } from "vitest"
import { CURIOUS_PROMPT, CURIOUS_OFF } from "../../../shared/curiousMode"
import { restoreCompactedPreference, setCuriousPreference } from "../../agents/curiousPreference"
import { withManagedCuriosity } from "../../agents/managedCuriosity"
import type { AgentRuntime } from "../../agents/runtimeTypes"
const state = vi.hoisted(() => new Map<string, Record<string, unknown>>())
vi.mock("../../lib/sessionConfigStore", () => ({
  sessionConfigKey: (id: string) => id,
  readSessionConfig: async (id: string) => state.get(id) ?? {},
  updateSessionConfig: async (id: string, patch: () => Record<string, unknown>) => state.set(id, { ...state.get(id), ...patch() }),
}))

it("serializes toggles and reapplies the latest preference after compaction", async () => {
  const client = { call: vi.fn().mockResolvedValue({}), getActiveTurnId: () => "turn", resumeThread: vi.fn() }
  await Promise.all([setCuriousPreference(client, "chat", true), setCuriousPreference(client, "chat", false), restoreCompactedPreference(client, "chat")])
  expect(client.resumeThread).not.toHaveBeenCalled()
  expect(client.call.mock.calls.map(([method]) => method)).toEqual(Array(3).fill("thread/inject_items"))
  expect(client.call.mock.calls.map(([, p]) => p.items[0].content[0].text)).toEqual([expect.stringContaining(CURIOUS_PROMPT),expect.stringContaining(CURIOUS_OFF),expect.stringContaining(CURIOUS_OFF)])
  await restoreCompactedPreference(client, "unrelated")
  expect(client.call).toHaveBeenCalledTimes(3)
})

it("preserves separate choices for identically named threads in two accounts", async () => {
  const a = "i-accountA__dGhyZWFk", b = "i-accountB__dGhyZWFk"
  const send = vi.fn().mockResolvedValue({ delivery: "started" })
  const runtime = withManagedCuriosity({ send, start: vi.fn().mockResolvedValue({ sessionId: a }) } as unknown as AgentRuntime)
  await runtime.start({ curiousMode: true, cwd: "project", dirName: "project", message: "Start" })
  await runtime.send(a, { message: "Continue" })
  await runtime.send(b, { message: "Continue" })
  expect(send.mock.calls[0][1].message).toContain(CURIOUS_PROMPT)
  expect(send.mock.calls[1][1].message).toBe("Continue")
})
