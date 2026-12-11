// @vitest-environment node

/**
 * Answering a Codex question.
 *
 * Codex's `request_user_input_async` has no reply channel: it returns
 * `{"accepted":true}` to the model at once and the thread reads its next
 * message as the answer. So the runtime answers with that message for its
 * caller to send — steering the asking turn if it is still running, opening a
 * new one if it is not — and the pending question is cleared by any message,
 * however the reader typed it.
 */

import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ModelOption } from "../../agents/modelCatalog"
vi.mock("../../lib/sessionOrigins", () => ({ sessionOrigin: vi.fn(async () => null) }))
vi.mock("../../agents/codexHandoffNotifications", () => ({ notifyModelHandoff: vi.fn(async () => {}) }))

const { codex, execution, stored, fetchModels } = vi.hoisted(() => ({
  fetchModels: vi.fn<() => Promise<ModelOption[] | null>>(),
  stored: { config: {} as Record<string, unknown> },
  codex: {
    call: vi.fn(async (_method: string, _params?: unknown) => ({} as unknown)),
    listPendingApprovals: vi.fn(() => [] as unknown[]),
    listApprovalThreadIds: vi.fn(() => [] as string[]),
    respondApproval: vi.fn(async () => {}),
    getActiveTurnId: vi.fn(() => undefined as string | undefined),
    listActiveTurns: vi.fn(() => [] as unknown[]),
    interruptTurn: vi.fn(async () => ({})),
    subscribe: vi.fn(() => () => {}),
    waitForCompletion: vi.fn(() => new Promise(() => {})),
    shutdown: vi.fn(async () => {}),
  },
  execution: {
    resumeCodexContext: vi.fn(async (_client: unknown, id: string, options: { onThreadReady?: (response: Record<string, unknown>) => unknown }) => {
      const response = { thread: { id }, model: "gpt-6.1-sol" }
      await options.onThreadReady?.(response)
      return response
    }),
    continueCodexExecution: vi.fn(async () => ({
      action: "started" as const,
      threadId: "thread-1",
      turnId: "turn-2",
      turnModel: {},
    })),
  },
}))

vi.mock("../../agents/codexAppServer", () => ({
  codexAppServer: codex,
  CODEX_CLIENT_CAPABILITIES: { experimentalApi: false },
}))
vi.mock("../../agents/codexExecution", () => ({
  resumeCodexContext: execution.resumeCodexContext,
  continueCodexExecution: execution.continueCodexExecution,
  startCodexExecution: vi.fn(),
  getCodexThreadIdentity: vi.fn(() => null),
  isCodexAppServerUnavailable: vi.fn(() => false),
}))
vi.mock("../../lib/sessionConfigStore", () => ({
  sessionConfigKey: (id: string) => id,
  readSessionConfig: async () => stored.config,
  updateSessionConfig: async (_id: string, change: (value: Record<string, unknown>) => Record<string, unknown>) => { stored.config = { ...stored.config, ...change(stored.config) }; return { config: stored.config } },
}))
vi.mock("../../agents/codexModels", () => ({ fetchCodexModels: fetchModels }))
vi.mock("../../processRegistry", () => ({
  activeProcesses: new Map(),
  persistentSessions: new Map(),
  terminateTrackedSession: vi.fn(() => false),
  killTrackedProcesses: vi.fn(() => 0),
}))
vi.mock("../../agents/sessionCwd", () => ({
  resolveSessionCwd: vi.fn(async () => "/project"),
}))
vi.mock("../../agents/spawnError", () => ({
  friendlySpawnError: vi.fn((error: Error) => error.message),
}))
vi.mock("../../agents/tempImages", () => ({
  writeTempImageFiles: vi.fn(async () => []),
  cleanupTempFiles: vi.fn(async () => {}),
}))
vi.mock("../../helpers", () => ({
  join: (...parts: string[]) => parts.join("/"),
  readFile: vi.fn(),
  spawn: vi.fn(),
  unlink: vi.fn(),
  randomUUID: vi.fn(() => "generated-uuid"),
  createInterface: vi.fn(() => ({ on: vi.fn() })),
  getSessionMeta: vi.fn(async () => null),
  homedir: () => "/Users/me",
}))
vi.mock("../../sessionPaths", () => ({
  findJsonlPath: vi.fn(async () => null),
  findNewestCodexSessionForCwd: vi.fn(async () => null),
}))
vi.mock("../../agents/index", () => ({
  storeFor: (kind: string) => ({ kind, sessionsRoot: () => `/tmp/${kind}`, findSessionFile: async () => "/project/thread.jsonl" }),
  storeForPath: () => null,
}))
vi.mock("../../agents/codexMetadata", () => ({
  readCodexSessionIdentity: vi.fn(async () => ({ sessionId: "thread-1", cwd: "/project", isSubagent: false })),
}))

import { codexRuntime } from "../../agents/codexRuntime"
import { codexQuestions } from "../../agents/codexQuestions"
import { resolveSessionCwd } from "../../agents/sessionCwd"
import { AgentRuntimeError, type UserQuestionAnswers } from "../../agents/runtimeTypes"
import { unlink } from "../../helpers"
import { sessionOrigin } from "../../lib/sessionOrigins"
import { readCodexSessionIdentity } from "../../agents/codexMetadata"

function ask(questions: Array<{ title: string; options?: string[] }>): void {
  codexQuestions.observe({
    method: "item/completed",
    params: {
      threadId: "thread-1",
      turnId: "turn-1",
      completedAtMs: Date.now(),
      item: {
        type: "agentMessage",
        id: "call-q",
        text: questions[0].title,
        delivery: "async",
        questions: questions.map((question) => ({
          title: question.title,
          options: question.options ?? null,
        })),
      },
    },
  })
}

function sentOptions(): Record<string, unknown> | undefined {
  const call = execution.continueCodexExecution.mock.calls.at(-1) as
    | [unknown, string, Record<string, unknown>]
    | undefined
  return call?.[2]
}

function sentMessage(): string | undefined {
  return sentOptions()?.message as string | undefined
}

/** Answer the way the route does: accept, then send the message the answer became. */
async function answer(questionId: string, answers: UserQuestionAnswers): Promise<void> {
  const accepted = await codexRuntime.answerQuestion("thread-1", questionId, answers)
  if (accepted?.message) { const outcome = await codexRuntime.send("thread-1", accepted.message); if (outcome.delivery !== "busy") accepted.onDelivered?.() }
}

const fullAccess = {
  cwd: "/project",
  permissions: { mode: "bypassPermissions" },
  model: "gpt-5.3-codex",
  effort: "high",
  fastMode: true,
}
const modelCatalog: ModelOption[] = [
  { value: "", label: "Default", isDefault: true, resolvedModel: "primary", defaultReasoningEffort: "xhigh" },
  { value: "primary", label: "Primary", isDefault: true, defaultReasoningEffort: "xhigh" },
  { value: "gpt-6.1-sol", label: "Sol", defaultReasoningEffort: "high", supportedReasoningEfforts: [], serviceTiers: [] },
]

beforeEach(async () => {
  await codexRuntime.shutdown()
  vi.clearAllMocks()
  fetchModels.mockReset().mockResolvedValue(modelCatalog)
  stored.config = {}
  codex.call.mockImplementation(async (method) => method === "turn/start" ? { turn: { id: "cold-answer" } } : {})
  codexQuestions.clear("thread-1")
})

describe("handoff setup after a restart", () => {
  it.each(["work", "personal"])("installs the same native handoff for the %s account", async account => {
    vi.stubEnv("COGPIT_AGENT_INSTANCE_ID", account)
    vi.resetModules()
    const isolated = (await import("../../agents/codexRuntime")).codexRuntime
    try {
      stored.config = { model: "primary", effort: "high", serviceTier: "ultrafast" }
      expect(isolated.modelHandoff).toBeDefined()
      await isolated.modelHandoff!.prepare!("thread-1")
      expect(isolated.modelHandoff!.status("thread-1")).toMatchObject({ phase: "ready", preferredModel: "primary" })
      expect(execution.resumeCodexContext).toHaveBeenCalledWith(codex, "thread-1", expect.objectContaining({ automaticHandoff: true, serviceTier: "ultrafast" }))
    } finally { await isolated.shutdown(); vi.unstubAllEnvs() }
  })
  it("registers a delegated crew worker independently of its parent", async () => {
    vi.mocked(sessionOrigin).mockResolvedValueOnce({ parentSessionId: "parent", createdAt: 1 })
    stored.config = { model: "primary", effort: "high" }
    await codexRuntime.modelHandoff!.prepare!("thread-1")
    expect(execution.resumeCodexContext).toHaveBeenCalledWith(codex, "thread-1", expect.objectContaining({ automaticHandoff: true }))
    expect(codexRuntime.modelHandoff!.status("thread-1")).toMatchObject({ phase: "ready", preferredModel: "primary" })
    expect(codexRuntime.modelHandoff!.status("parent").preferredModel).toBeUndefined()
  })

  it("keeps native attached subagents outside independent handoff setup", async () => {
    vi.mocked(readCodexSessionIdentity).mockResolvedValueOnce({ sessionId: "thread-1", cwd: "/project", gitBranch: "", isSubagent: true, parentSessionId: "parent" })
    await codexRuntime.modelHandoff!.prepare!("thread-1")
    expect(execution.resumeCodexContext).not.toHaveBeenCalled()
  })

  it("reconnects a saved thread without sending a message and shares concurrent setup", async () => {
    stored.config = { model: "primary", effort: "high", serviceTier: "ultrafast" }
    expect(codexRuntime.modelHandoff!.status("thread-1").phase).toBe("pending")
    await Promise.all([codexRuntime.modelHandoff!.prepare!("thread-1"), codexRuntime.modelHandoff!.prepare!("thread-1")])
    expect(execution.resumeCodexContext).toHaveBeenCalledTimes(1)
    expect(execution.resumeCodexContext).toHaveBeenCalledWith(codex, "thread-1", expect.objectContaining({
      cwd: "/project", model: "primary", effort: "high", serviceTier: "ultrafast", excludeTurns: true, reloadContextWindow: true,
    }))
    expect(codexRuntime.modelHandoff!.status("thread-1")).toMatchObject({ phase: "ready", enabled: true, preferredModel: "primary" })
    expect(execution.continueCodexExecution).not.toHaveBeenCalled()
    expect(codex.call).not.toHaveBeenCalledWith("turn/start", expect.anything())
    await codexRuntime.modelHandoff!.prepare!("thread-1")
    expect(execution.resumeCodexContext).toHaveBeenCalledTimes(1)
  })

  it("applies the selected speed to the current ordinary turn as well as future turns", async () => {
    stored.config = { model: "primary" }
    await codexRuntime.modelHandoff!.prepare!("thread-1")
    stored.config.serviceTier = "ultrafast"
    codex.getActiveTurnId.mockReturnValue("active")
    codex.call.mockImplementation(async method => method === "turn/settings/update" ? { status: "applied" } : {})
    try {
      await codexRuntime.modelHandoff!.prefer!("thread-1", ["serviceTier"])
      expect(codex.call).toHaveBeenCalledWith("thread/settings/update", expect.objectContaining({ serviceTier: "ultrafast" }))
      expect(codex.call).toHaveBeenCalledWith("turn/settings/update", { threadId: "thread-1", turnId: "active", serviceTier: "ultrafast" })
    } finally { codex.getActiveTurnId.mockReturnValue(undefined) }
  })

  it("preserves disabled handoff when restoring a saved thread", async () => {
    stored.config = { automaticHandoff: false, model: "primary" }
    await codexRuntime.modelHandoff!.prepare!("thread-1")
    expect(codexRuntime.modelHandoff!.status("thread-1").enabled).toBe(false)
    expect(execution.resumeCodexContext).toHaveBeenCalledWith(codex, "thread-1", expect.objectContaining({ automaticHandoff: false }))
  })
})

describe("restored temporary question answers", () => {
  async function attach() {
    stored.config = { modelHandoffReceipt: { phase: "waiting", sourceTurnId: "source", sourceItemId: "item", fallbackTurnId: "asking", fallbackTurnIds: ["asking"], preferred: { model: "primary", effort: "xhigh", serviceTier: "priority" } } }
    await codexRuntime.send("cold-thread", { message: "yes", commandId: "durable-answer", answerQuestion: { instanceId: "default", sessionId: "cold-thread", requestId: "question", turnId: "asking" } })
  }

  it("keeps untouched native model and speed on an effort-only config write", async () => {
    await attach()
    stored.config = { ...stored.config, effort: "high" }
    await codexRuntime.modelHandoff!.prefer!("cold-thread", ["effort"])
    expect(codex.call).toHaveBeenLastCalledWith("thread/settings/update", { threadId: "cold-thread", model: "primary", effort: "high", serviceTier: "priority" })
  })

  it("serializes overlapping picker updates and applies the latest durable value", async () => {
    await attach()
    let release!: (models: ModelOption[]) => void
    fetchModels.mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
    stored.config = { ...stored.config, model: "choice-a" }
    const first = codexRuntime.modelHandoff!.prefer!("cold-thread", ["model"])
    await vi.waitFor(() => expect(release).toBeTypeOf("function"))
    stored.config = { ...stored.config, model: "choice-b", effort: "high" }
    const second = codexRuntime.modelHandoff!.prefer!("cold-thread", ["model", "effort"])
    release(modelCatalog)
    await Promise.all([first, second])
    expect(codex.call).toHaveBeenLastCalledWith("thread/settings/update", { threadId: "cold-thread", model: "choice-b", effort: "high", serviceTier: "priority" })
    expect(codexRuntime.modelHandoff!.status("cold-thread").preferredModel).toBe("choice-b")
  })

  it("rejects an effort reset when the catalog is unavailable and allows retry", async () => {
    await attach()
    stored.config = { ...stored.config, effort: "high" }
    await codexRuntime.modelHandoff!.prefer!("cold-thread", ["effort"])
    delete stored.config.effort
    const calls = codex.call.mock.calls.length
    fetchModels.mockResolvedValueOnce(null)
    await expect(codexRuntime.modelHandoff!.prefer!("cold-thread", ["effort"])).rejects.toThrow("default reasoning effort could not be resolved")
    expect(codex.call).toHaveBeenCalledTimes(calls)
    await codexRuntime.modelHandoff!.prefer!("cold-thread", ["effort"])
    expect(codex.call).toHaveBeenLastCalledWith("thread/settings/update", { threadId: "cold-thread", model: "primary", effort: "xhigh", serviceTier: "priority" })
  })
  it("loads a waiting receipt before selecting the answer model", async () => {
    stored.config = { modelHandoffReceipt: { phase: "waiting", sourceTurnId: "source", sourceItemId: "item", fallbackTurnId: "asking", fallbackTurnIds: ["asking"], preferred: { model: "primary", effort: "xhigh" } } }
    const result = await codexRuntime.send("cold-thread", { message: "yes", commandId: "durable-answer", answerQuestion: { instanceId: "default", sessionId: "cold-thread", requestId: "question", turnId: "asking" } })
    expect(result).toEqual({ delivery: "started", turnId: "cold-answer" })
    expect(codex.call).toHaveBeenCalledWith("turn/start", expect.objectContaining({ model: "gpt-6.1-sol", clientUserMessageId: "durable-answer" }))
    expect(codex.call).toHaveBeenLastCalledWith("thread/decrement_elicitation", expect.anything())
    expect(execution.continueCodexExecution).not.toHaveBeenCalled()
    stored.config = { ...stored.config, model: "", effort: "high" }
    await codexRuntime.modelHandoff!.prefer!("cold-thread", ["model", "effort"])
    expect(codex.call).toHaveBeenLastCalledWith("thread/settings/update", { threadId: "cold-thread", model: "primary", effort: "high", serviceTier: null })
    expect(stored.config.modelHandoffReceipt).toMatchObject({ preferred: { model: "primary", effort: "high" } })
  })

  it("preserves ownership metadata on the direct-answer route", async () => {
    ask([{ title: "Which month?" }])
    const accepted = await codexRuntime.answerQuestion("thread-1", "call-q", { "Which month?": "June" })
    expect(accepted?.message?.answerQuestion).toEqual(accepted?.durableQuestion)
    expect(accepted?.message?.answerQuestion?.turnId).toBe("turn-1")
  })
})

describe("codexRuntime.listPendingQuestions", () => {
  it("reports an asked question as answerable, keyed by its tool call id", () => {
    ask([{ title: "What is your budget?", options: ["Under 1000"] }])

    expect(codexRuntime.listPendingQuestions("thread-1")).toEqual([{
      sessionId: "thread-1",
      toolUseId: "call-q",
      askedAt: expect.any(Number),
      skippable: true,
      questions: [{
        question: "What is your budget?",
        multiSelect: false,
        allowFreeform: true,
        options: [{ label: "Under 1000", hasPreview: false }],
      }],
    }])
  })

  it("keeps the question pending until its answer is sent", async () => {
    ask([{ title: "What is your budget?" }])
    const accepted = await codexRuntime.answerQuestion("thread-1", "call-q", { "What is your budget?": "900" })

    expect(codexRuntime.listPendingQuestions("thread-1")).toHaveLength(1)
    await codexRuntime.send("thread-1", accepted!.message!)
    expect(codexRuntime.listPendingQuestions("thread-1")).toHaveLength(1)
    accepted!.onDelivered?.()
    expect(codexRuntime.listPendingQuestions("thread-1")).toEqual([])
  })
})

describe("codexRuntime.answerQuestion", () => {
  it("accepts a custom answer to a multiple-choice question without echoing the question", async () => {
    ask([{ title: "What is your budget?", options: ["Under 800", "Over 1000"] }])

    expect(await codexRuntime.answerQuestion(
      "thread-1",
      "call-q",
      { "What is your budget?": "About 900 a month" },
    )).toMatchObject({ message: { message: "About 900 a month" }, durableQuestion: { sessionId: "thread-1", requestId: "call-q" }, onDelivered: expect.any(Function) })
    expect(execution.continueCodexExecution).not.toHaveBeenCalled()
  })

  it("accepts a chat reply or an explicit skip for a group without choosing any option", async () => {
    ask([{ title: "Which month?" }, { title: "Which city?" }])
    const reply = await codexRuntime.answerQuestion("thread-1", "call-q", "Change of plan", "replied_in_chat")
    expect(reply?.message?.message).toBe("Change of plan")
    const skip = await codexRuntime.answerQuestion("thread-1", "call-q", [], "skipped")
    expect(skip?.message?.message).toBe("I’m skipping the following questions.\nWhich month?\nWhich city?")
    expect(skip?.durableQuestion).toEqual(reply?.durableQuestion)
  })

  it("labels each answer when the agent asked more than one question", async () => {
    ask([{ title: "Which month?" }, { title: "Do you have a car?" }])

    await answer("call-q", {
      "Which month?": "June",
      "Do you have a car?": "No",
    })

    expect(sentMessage()).toBe("Which month?\nJune\n\nDo you have a car?\nNo")
  })

  it("joins a multi-select answer array into one message", async () => {
    ask([{ title: "Which regions?" }])

    await answer("call-q", ["Alps, Jura"])

    expect(sentMessage()).toBe("Alps, Jura")
  })

  it("rejects unmatched answer keys and leaves the question pending", async () => {
    ask([{ title: "Which month?" }])
    await expect(answer("call-q", { "Which month": "June" })).rejects.toThrow("Answer every question")
    expect(codexRuntime.listPendingQuestions("thread-1")).toHaveLength(1)
  })

  it("keeps the access mode, cwd and model the thread was last sent with", async () => {
    await codexRuntime.send("thread-1", { message: "Plan a trip", ...fullAccess })
    ask([{ title: "Which month?" }])

    await answer("call-q", { "Which month?": "June" })

    expect(sentOptions()).toMatchObject({ message: "June", ...fullAccess })
    expect(resolveSessionCwd).toHaveBeenLastCalledWith("/project", undefined, expect.any(Function))
  })

  it("refuses an unknown question rather than sending a stray message", async () => {
    ask([{ title: "Which month?" }])

    expect(await codexRuntime.answerQuestion("thread-1", "other-call", { a: "b" })).toBeNull()
    expect(execution.continueCodexExecution).not.toHaveBeenCalled()
  })

  it("rejects an empty answer", async () => {
    ask([{ title: "Which month?" }])

    await expect(codexRuntime.answerQuestion("thread-1", "call-q", { "Which month?": "  " }))
      .rejects.toThrow(AgentRuntimeError)
    expect(execution.continueCodexExecution).not.toHaveBeenCalled()
  })
})

describe("codexRuntime.send", () => {
  it("keeps a pending question after an unrelated message", async () => {
    ask([{ title: "Which month?" }])

    await codexRuntime.send("thread-1", { message: "June, and I will have a car" })

    expect(codexRuntime.listPendingQuestions("thread-1")).toHaveLength(1)
  })

  it("clears omitted model options on a normal send and uses the new settings for answers", async () => {
    await codexRuntime.send("thread-1", { message: "Plan a trip", ...fullAccess })

    await codexRuntime.send("thread-1", {
      message: "Now read-only",
      permissions: { mode: "plan" },
    })

    expect(sentOptions()).toMatchObject({
      cwd: "/project",
      message: "Now read-only",
      permissions: { mode: "plan" },
      model: undefined,
      effort: undefined,
      fastMode: undefined,
    })

    ask([{ title: "Which month?" }])
    await answer("call-q", { "Which month?": "June" })

    expect(sentOptions()).toMatchObject({
      cwd: "/project",
      message: "June",
      permissions: { mode: "plan" },
      model: undefined,
      effort: undefined,
      fastMode: undefined,
    })
  })

  it("keeps the previous settings when a send fails", async () => {
    await codexRuntime.send("thread-1", { message: "Plan a trip", ...fullAccess })
    execution.continueCodexExecution.mockRejectedValueOnce(new Error("Send failed"))

    await expect(codexRuntime.send("thread-1", {
      message: "Now read-only",
      permissions: { mode: "plan" },
    })).rejects.toThrow("Send failed")

    ask([{ title: "Which month?" }])
    await answer("call-q", { "Which month?": "June" })

    expect(sentOptions()).toMatchObject({ message: "June", ...fullAccess })
  })
})

describe("remembered question settings lifecycle", () => {
  it("clears settings when the runtime shuts down", async () => {
    await codexRuntime.send("thread-1", { message: "Plan a trip", ...fullAccess })
    await codexRuntime.shutdown()

    ask([{ title: "Which month?" }])
    await answer("call-q", { "Which month?": "June" })

    expect(sentOptions()).toMatchObject({
      permissions: undefined,
      model: undefined,
      effort: undefined,
      fastMode: undefined,
    })
    expect(resolveSessionCwd).toHaveBeenLastCalledWith(undefined, undefined, expect.any(Function))
  })

  it("clears settings only after the session is deleted successfully", async () => {
    await codexRuntime.send("thread-1", { message: "Plan a trip", ...fullAccess })
    vi.mocked(unlink).mockRejectedValueOnce(new Error("Delete failed"))

    await expect(codexRuntime.deleteSession("thread-1", "/project/thread-1.jsonl"))
      .rejects.toThrow("Delete failed")
    ask([{ title: "Which month?" }])
    await answer("call-q", { "Which month?": "June" })
    expect(sentOptions()).toMatchObject({ message: "June", ...fullAccess })

    await codexRuntime.deleteSession("thread-1", "/project/thread-1.jsonl")
    ask([{ title: "Which month?" }])
    await answer("call-q", { "Which month?": "July" })
    expect(sentOptions()).toMatchObject({
      permissions: undefined,
      model: undefined,
      effort: undefined,
      fastMode: undefined,
    })
    expect(resolveSessionCwd).toHaveBeenLastCalledWith(undefined, undefined, expect.any(Function))
  })
})
