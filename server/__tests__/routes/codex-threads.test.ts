// @vitest-environment node
import { EventEmitter } from "node:events"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Middleware, UseFn } from "../../helpers"
import { AgentRuntimeError, type AgentRuntime } from "../../agents/runtimeTypes"
import { orchestrationStore } from "../../orchestration/storage"
import { instanceSessionId } from "../../../shared/session/instances"
const handoff = vi.hoisted(() => ({ current: undefined as AgentRuntime["modelHandoff"], scoped: vi.fn() }))
vi.mock("../../agents/runtimes", () => ({
  runtimeFor: (_kind: string, instanceId: string) => instanceId === "default"
    ? { modelHandoff: handoff.current }
    : handoff.scoped(instanceId),
}))
import {
  registerCodexThreadRoutes,
  type CodexThreadClient,
} from "../../routes/codex-threads"

interface FakeResponse {
  statusCode: number
  setHeader: ReturnType<typeof vi.fn>
  end: ReturnType<typeof vi.fn>
  json: () => unknown
}

function createClient(): CodexThreadClient {
  return {
    getActiveTurnId: vi.fn(),
    resumeThread: vi.fn().mockResolvedValue({ thread: { id: "thread-1" } }),
    getGoal: vi.fn().mockResolvedValue({ goal: null }),
    setGoal: vi.fn().mockResolvedValue({
      goal: { threadId: "thread-1", objective: "Ship it" },
    }),
    clearGoal: vi.fn().mockResolvedValue({ cleared: true }),
    steerTurn: vi.fn().mockResolvedValue({ turnId: "turn-1" }),
    interruptTurn: vi.fn().mockResolvedValue({}),
  } as unknown as CodexThreadClient
}

function register(client: CodexThreadClient): Map<string, Middleware> {
  const handlers = new Map<string, Middleware>()
  const use: UseFn = (path, handler) => handlers.set(path, handler)
  registerCodexThreadRoutes(use, client)
  return handlers
}

async function invoke(
  handler: Middleware,
  options: { method: string; url?: string; body?: unknown },
): Promise<{ response: FakeResponse; next: ReturnType<typeof vi.fn> }> {
  const req = new EventEmitter() as EventEmitter & {
    method: string
    url: string
  }
  req.method = options.method
  req.url = options.url ?? "/"

  let payload = ""
  const response: FakeResponse = {
    statusCode: 200,
    setHeader: vi.fn(),
    end: vi.fn((value?: string) => {
      payload = value ?? ""
    }),
    json: () => JSON.parse(payload) as unknown,
  }
  const next = vi.fn()
  handler(
    req as unknown as Parameters<Middleware>[0],
    response as unknown as Parameters<Middleware>[1],
    next,
  )
  if (options.body !== undefined) {
    req.emit("data", JSON.stringify(options.body))
  }
  req.emit("end")
  await vi.waitFor(() => {
    expect(response.end.mock.calls.length + next.mock.calls.length).toBeGreaterThan(0)
  })
  return { response, next }
}

describe("Codex thread routes", () => {
  let client: CodexThreadClient
  let handlers: Map<string, Middleware>

  beforeEach(() => {
    handoff.current = undefined
    handoff.scoped.mockReset()
    client = createClient()
    handlers = register(client)
  })

  it("compacts the named provider thread on its own worker", async () => {
    const id = instanceSessionId("refuseless", "thread-7")
    const compact = vi.fn().mockResolvedValue({})
    handoff.scoped.mockReturnValue({ threadControl: { compact } })
    const result = await invoke(handlers.get("/api/codex/threads")!, {
      method: "POST", url: `/${id}/compact`, body: {},
    })
    expect(result.response.statusCode).toBe(202)
    expect(handoff.scoped).toHaveBeenCalledWith("refuseless")
    expect(compact).toHaveBeenCalledWith(id)
    expect(client.interruptTurn).not.toHaveBeenCalled()
  })

  it("prepares handoff before a resumed goal can start its turn", async () => {
    const prepare = vi.fn(async () => true)
    handoff.current = {
      status: vi.fn(), configure: vi.fn(), continue: vi.fn(), restore: vi.fn(), supersede: vi.fn(),
      cancelPending: vi.fn(), resume: vi.fn(), prompt: "", prepare,
    }
    const resumed = await invoke(handlers.get("/api/codex/goals")!, {
      method: "POST", url: "/thread-1", body: { status: "active" },
    })
    expect(resumed.response.statusCode).toBe(200)
    expect(prepare).toHaveBeenCalledWith("thread-1")
    expect(prepare.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(client.setGoal).mock.invocationCallOrder[0]!)
    expect(client.resumeThread).not.toHaveBeenCalled()
  })

  it("gets, sets, and clears persisted thread goals", async () => {
    const handler = handlers.get("/api/codex/goals")!

    const get = await invoke(handler, { method: "GET", url: "/thread-1" })
    expect(get.response.json()).toEqual({ goal: null })
    expect(client.getGoal).toHaveBeenCalledWith("thread-1")

    const post = await invoke(handler, {
      method: "POST",
      url: "/thread-1",
      body: { objective: "Ship it", status: "active", tokenBudget: 40_000 },
    })
    expect(post.response.statusCode).toBe(200)
    expect(client.resumeThread).toHaveBeenCalledWith("thread-1", { excludeTurns: true })
    expect(vi.mocked(client.resumeThread).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(client.setGoal).mock.invocationCallOrder[0]!)
    expect(client.setGoal).toHaveBeenCalledWith("thread-1", {
      objective: "Ship it",
      status: "active",
      tokenBudget: 40_000,
      origin: "user",
    })

    const remove = await invoke(handler, {
      method: "DELETE",
      url: "/thread-1",
    })
    expect(remove.response.json()).toEqual({ cleared: true })
    expect(client.clearGoal).toHaveBeenCalledWith("thread-1", "user")
  })

  it.each(["current", "previous"])("uses the current account for goal and turn actions from the %s address", async address => {
    const nativeId = "thread-1"
    const scopedId = instanceSessionId("work", nativeId)
    if (address === "previous") {
      const store = orchestrationStore()
      const binding = { hostId: "local", agent: "codex" as const, instanceId: "default", sessionId: nativeId, nativeSessionId: nativeId }
      const conversation = store.ensureConversation(binding)
      store.transition(conversation.id, conversation.revision, { ...binding, instanceId: "work", sessionId: scopedId })
    }
    const threadControl = {
      getGoal: vi.fn(async () => ({ goal: null })),
      setGoal: vi.fn(async () => ({ goal: { threadId: scopedId, objective: "Ship it" } })),
      clearGoal: vi.fn(async () => ({ cleared: true })),
      steerTurn: vi.fn(async () => ({ turnId: "turn-1" })),
      interruptTurn: vi.fn(async () => ({})),
    }
    handoff.scoped.mockReturnValue({ threadControl })
    const goals = handlers.get("/api/codex/goals")!
    const turns = handlers.get("/api/codex/threads")!
    const url = "/" + (address === "previous" ? nativeId : scopedId)
    expect((await invoke(goals, { method: "GET", url })).response.statusCode).toBe(200)
    expect((await invoke(goals, { method: "POST", url, body: { objective: "Ship it", status: "active" } })).response.json())
      .toEqual({ goal: { threadId: scopedId, objective: "Ship it" } })
    expect((await invoke(goals, { method: "DELETE", url })).response.statusCode).toBe(200)
    expect((await invoke(turns, { method: "POST", url: url + "/steer", body: { input: "Focus on tests" } })).response.statusCode).toBe(200)
    expect((await invoke(turns, { method: "POST", url: url + "/interrupt", body: { turnId: "turn-1" } })).response.statusCode).toBe(200)

    expect(handoff.scoped.mock.calls).toEqual(Array.from({ length: 5 }, () => ["work"]))
    expect(threadControl.getGoal).toHaveBeenCalledWith(scopedId)
    expect(threadControl.setGoal).toHaveBeenCalledWith(scopedId, { objective: "Ship it", status: "active" }, true)
    expect(threadControl.clearGoal).toHaveBeenCalledWith(scopedId)
    expect(threadControl.steerTurn).toHaveBeenCalledWith(scopedId, "Focus on tests", undefined)
    expect(threadControl.interruptTurn).toHaveBeenCalledWith(scopedId, "turn-1")
    for (const operation of Object.values(client)) expect(operation).not.toHaveBeenCalled()
  })

  it("does not fall back to the default account when a scoped account no longer exists", async () => {
    handoff.scoped.mockImplementation(() => { throw new AgentRuntimeError(404, "INSTANCE_NOT_FOUND", "Provider instance not found") })
    const result = await invoke(handlers.get("/api/codex/goals")!, {
      method: "POST",
      url: "/" + instanceSessionId("removed", "thread-1"),
      body: { objective: "Ship it", status: "active" },
    })
    expect(result.response.statusCode).toBe(404)
    expect(result.response.json()).toMatchObject({ code: "INSTANCE_NOT_FOUND" })
    expect(client.resumeThread).not.toHaveBeenCalled()
  })

  it("matches the native 4,000 code-point limit for goal objectives", async () => {
    const handler = handlers.get("/api/codex/goals")!
    const objective = "\u{1f680}".repeat(4_000)
    const valid = await invoke(handler, {
      method: "POST", url: "/thread-1", body: { objective: `  ${objective}  `, status: "paused" },
    })
    expect(valid.response.statusCode).toBe(200)
    expect(client.setGoal).toHaveBeenCalledWith("thread-1", { objective, status: "paused", origin: "user" })
    const tooLong = await invoke(handler, {
      method: "POST", url: "/thread-1", body: { objective: objective + "x" },
    })
    expect(tooLong.response.statusCode).toBe(400)
    expect(tooLong.response.json()).toMatchObject({ code: "INVALID_GOAL" })
    expect(client.setGoal).toHaveBeenCalledTimes(1)
  })

  it("validates goal ids and payloads before calling app-server", async () => {
    const handler = handlers.get("/api/codex/goals")!
    const invalidId = await invoke(handler, {
      method: "GET",
      url: "/bad%2Fthread",
    })
    expect(invalidId.response.statusCode).toBe(400)
    expect(invalidId.response.json()).toMatchObject({
      code: "INVALID_THREAD_ID",
    })

    const invalidGoal = await invoke(handler, {
      method: "POST",
      url: "/thread-1",
      body: { objective: "" },
    })
    expect(invalidGoal.response.statusCode).toBe(400)
    expect(invalidGoal.response.json()).toMatchObject({ code: "INVALID_GOAL" })
    expect(client.setGoal).not.toHaveBeenCalled()
  })

  it.each([
    [{ type: "audio", url: "data:audio/wav;base64,UklGRg==" }],
    [{ type: "localAudio", path: "/tmp/note.wav" }],
  ])("refuses to steer with an input item of a type it does not take: %o", async (item) => {
    const handler = handlers.get("/api/codex/threads")!
    const steer = await invoke(handler, {
      method: "POST",
      url: "/thread-1/steer",
      body: { input: [{ type: "text", text: "Listen to this" }, item] },
    })
    expect(steer.response.statusCode).toBe(400)
    expect(steer.response.json()).toMatchObject({ code: "INVALID_INPUT" })
    expect(client.steerTurn).not.toHaveBeenCalled()
  })

  it("steers and interrupts the active native turn", async () => {
    const handler = handlers.get("/api/codex/threads")!
    const steer = await invoke(handler, {
      method: "POST",
      url: "/thread-1/steer",
      body: { input: "Focus on tests", expectedTurnId: "turn-1" },
    })
    expect(steer.response.json()).toEqual({ turnId: "turn-1" })
    expect(client.steerTurn).toHaveBeenCalledWith(
      "thread-1",
      "Focus on tests",
      "turn-1",
    )

    const interrupt = await invoke(handler, {
      method: "POST",
      url: "/thread-1/interrupt",
      body: {},
    })
    expect(interrupt.response.json()).toEqual({ success: true })
    expect(client.interruptTurn).toHaveBeenCalledWith("thread-1", undefined)
  })
})
