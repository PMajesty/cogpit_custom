// @vitest-environment node
import { IncomingMessage } from "node:http"
import { Socket } from "node:net"
import { afterEach, expect, it, vi } from "vitest"
import { initializeChatWatchdogs, listWatchdogs, recordDueWatchdogs, updateWatchdogs, watchedChats } from "../../lib/chatWatchdogs"
import { closeCommandDispatcher, commandDispatcher } from "../../lib/durableSend"
import { runtimeFor, resolveSessionAgent } from "../../agents/runtimes"
import { descriptorFor } from "../../../shared/session/agent-descriptors"
import type { AgentRuntime } from "../../agents/runtimeTypes"
import { queueContext } from "../../lib/sessionQueue"

vi.mock("../../lib/sessionQueue", () => ({ queueContext: vi.fn() }))
vi.mock("../../agents/runtimes", async original => ({ ...await original<Record<string, unknown>>(), runtimeFor: vi.fn(), resolveSessionAgent: vi.fn() }))
afterEach(() => { closeCommandDispatcher(); vi.useRealTimers() })

it("isolates each chat, catches up once and suppresses overlapping reminders", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  const req = new IncomingMessage(new Socket())
  const store = commandDispatcher().store
  const conversation = store.ensureConversation({ sessionId: "first", agent: "codex", hostId: "local", instanceId: "default" })
  vi.mocked(queueContext).mockResolvedValue({ conversation } as Awaited<ReturnType<typeof queueContext>>)
  const input = { action: "add", minutes: 3, message: "Review progress" }
  const [watch] = await updateWatchdogs(req, "first", input, "same-invocation")
  expect(await updateWatchdogs(req, "first", input, "same-invocation")).toHaveLength(1)
  expect(watchedChats(req)).toEqual([{ sessionId: "first", count: 1 }])
  expect(listWatchdogs(req, "second")).toEqual([])
  await expect(updateWatchdogs(req, "second", { action: "remove", id: watch.id })).rejects.toMatchObject({ status: 404 })
  vi.setSystemTime(watch.nextDueAt! + 7 * 60000)
  recordDueWatchdogs(store)
  expect(listWatchdogs(req, "first")[0].nextDueAt).toBe(watch.nextDueAt! + 9 * 60000)
  vi.setSystemTime(watch.nextDueAt! + 10 * 60000)
  recordDueWatchdogs(store)
  const runs = store.occurrences("local", watch.id)
  expect(runs).toHaveLength(1)
  expect(runs[0]).toMatchObject({ action: "session.send", guarded: true })
  expect(store.grant(runs[0].grant!.grantId)?.target.sessionId).toBe("first")
  expect(await updateWatchdogs(req, "first", { action: "remove", id: watch.id })).toEqual([])
  expect(watchedChats(req)).toEqual([])
  expect(store.occurrence("local", runs[0].id)?.state).toBe("cancelled")
})

it("delivers the instruction to the same active chat through the provider send path", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  const dispatcher = commandDispatcher()
  const binding = { hostId: "local", agent: "codex" as const, instanceId: "default", sessionId: "active-chat", filePath: "/test/active-chat.jsonl" }
  const conversation = dispatcher.store.ensureConversation(binding)
  vi.mocked(queueContext).mockResolvedValue({ conversation } as Awaited<ReturnType<typeof queueContext>>)
  const send = vi.fn(async () => ({ delivery: "steered", turnId: "existing-turn" }))
  const runtime = { kind: binding.agent, instanceId: "default", descriptor: descriptorFor(binding.agent), activity: () => ({ live: true, running: true }), send } as unknown as AgentRuntime
  initializeChatWatchdogs()
  vi.mocked(runtimeFor).mockReturnValue(runtime)
  vi.mocked(resolveSessionAgent).mockResolvedValue({ kind: binding.agent, filePath: binding.filePath, instanceId: "default" })
  const [watch] = await updateWatchdogs(new IncomingMessage(new Socket()), binding.sessionId, { action: "add", minutes: 1, message: "Review progress" })
  await dispatcher.tick()
  expect(send).not.toHaveBeenCalled()
  vi.setSystemTime(watch.nextDueAt!)
  await vi.waitFor(async () => {
    await dispatcher.tick()
    expect(send).toHaveBeenCalledWith(binding.sessionId, expect.objectContaining({ message: expect.stringContaining("Review progress"), deliveryIntent: "steer" }))
  })
})
