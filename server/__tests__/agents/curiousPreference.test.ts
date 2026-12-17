// @vitest-environment node
import { expect, it, vi } from "vitest"
import { curiosityLevels, curiosityPrompt, CURIOUS_OFF } from "../../../shared/curiousMode"
import { applyPendingPreference, restoreCompactedPreference, setCuriousPreference } from "../../agents/curiousPreference"
import { withManagedCuriosity } from "../../agents/managedCuriosity"
import type { AgentRuntime } from "../../agents/runtimeTypes"
const state = vi.hoisted(() => new Map<string, Record<string, unknown>>())
vi.mock("../../lib/sessionConfigStore", () => ({
  sessionConfigKey: (id: string) => id,
  readSessionConfig: async (id: string) => state.get(id) ?? {},
  updateSessionConfig: async (id: string, patch: () => Record<string, unknown>) => state.set(id, { ...state.get(id), ...patch() }),
}))

it("keeps the same focus on user intent at every depth and removes it when off", () => {
  const active = curiosityLevels.filter(level => level !== "off").map(curiosityPrompt)
  expect(new Set(active).size).toBe(active.length)
  for (const prompt of active) {
    expect(prompt).toContain("Picture me using the result")
    expect(prompt.match(/\[!CURIOUS\]/g)).toHaveLength(1)
  }
  expect(curiosityPrompt("off")).not.toContain("[!CURIOUS]")
})

it("serializes toggles and reapplies the latest preference after compaction", async () => {
  const client = { call: vi.fn().mockResolvedValue({}), getActiveTurnId: () => "turn", resumeThread: vi.fn() }
  await Promise.all([setCuriousPreference(client, "chat", "curious"), setCuriousPreference(client, "chat", "off"), restoreCompactedPreference(client, "chat")])
  expect(client.resumeThread).not.toHaveBeenCalled()
  expect(client.call.mock.calls.map(([method]) => method)).toEqual(Array(3).fill("thread/inject_items"))
  expect(client.call.mock.calls.map(([, p]) => p.items[0].content[0].text)).toEqual([expect.stringContaining(curiosityPrompt("curious")),expect.stringContaining(CURIOUS_OFF),expect.stringContaining(CURIOUS_OFF)])
  await restoreCompactedPreference(client, "unrelated")
  expect(client.call).toHaveBeenCalledTimes(3)
})

it("preserves separate choices for identically named threads in two accounts", async () => {
  const a = "i-accountA__dGhyZWFk", b = "i-accountB__dGhyZWFk"
  const send = vi.fn().mockResolvedValue({ delivery: "started" })
  const start = vi.fn().mockResolvedValue({ sessionId: a })
  const runtime = withManagedCuriosity({ send, start } as unknown as AgentRuntime)
  await runtime.start({ curiousMode: "max", cwd: "project", dirName: "project", message: "Start" })
  state.set(b, { curiousMode: "deep" })
  await runtime.send(a, { message: "Continue" })
  await runtime.send(b, { message: "Continue" })
  await runtime.send("untouched", { message: "Continue" })
  expect(start.mock.calls[0][0].message).toContain(curiosityPrompt("max"))
  expect(send.mock.calls[0][1].message).toContain(curiosityPrompt("max"))
  expect(send.mock.calls[1][1].message).toContain(curiosityPrompt("deep"))
  expect(send.mock.calls[2][1].message).toBe("Continue")
})

it("defers the most recent level until a cold thread resumes, then restores it after compaction", async () => {
  const client = { call: vi.fn().mockResolvedValue({ data: [] }), getActiveTurnId: () => undefined }
  await setCuriousPreference(client, "cold", "deep")
  await setCuriousPreference(client, "cold", "max")
  expect(state.get("cold")).toMatchObject({ curiousMode: "max", curiousModePending: true })
  expect(client.call.mock.calls.map(([method]) => method)).toEqual(["thread/loaded/list", "thread/loaded/list"])
  await applyPendingPreference(client, "cold")
  await applyPendingPreference(client, "cold")
  await restoreCompactedPreference(client, "cold")
  const prompts = client.call.mock.calls.slice(2).map(([, p]) => p.items[0].content[0].text)
  expect(prompts).toEqual(Array(2).fill(expect.stringContaining(curiosityPrompt("max"))))
  expect(prompts[0]).not.toContain(curiosityPrompt("deep"))
})

it("maps the legacy boolean to the current Curious prompt and Off", async () => {
  const client = { call: vi.fn().mockResolvedValue({}) }
  state.set("legacy", { curiousMode: true, curiousModePending: true })
  await applyPendingPreference(client, "legacy")
  state.set("legacy", { curiousMode: false })
  await restoreCompactedPreference(client, "legacy")
  expect(client.call.mock.calls.map(([, p]) => p.items[0].content[0].text)).toEqual([
    expect.stringContaining(curiosityPrompt("curious")), expect.stringContaining(CURIOUS_OFF),
  ])
})
