import type { ActiveCuriosity } from "../../shared/curiousMode"
import { isAbsolute, relative, resolve, sep } from "node:path"
import {
  CodexAppServerError,
  CodexAppServerRpcError,
  type CodexThread,
  type JsonObject,
  type ThreadResponse,
  type TurnResponse,
  type TurnSteerResponse,
  type UserInput,
} from "./codexAppServer"
import { descriptorFor, type PermissionsConfig } from "../../shared/session/agent-descriptors"
import { storeFor } from "."
import { codexSessionConfig } from "./codexSessionConfig"
import { setCuriousPreference } from "./curiousPreference"
import { pluginSkillContext } from "../plugins/skillContext"
import { uncompressedTranscriptName } from "./transcriptFile"
import { withRefusalInstruction } from "./codexHandoff"

export interface CodexExecutionClient {
  start(): Promise<unknown>
  startThread(params?: JsonObject): Promise<ThreadResponse>
  resumeThread(threadId: string, options?: JsonObject): Promise<ThreadResponse>
  startTurn(params: JsonObject & { threadId: string; input: UserInput[] }): Promise<TurnResponse>
  steerTurn(
    threadId: string,
    input: UserInput[],
    expectedTurnId?: string,
  ): Promise<TurnSteerResponse>
  interruptTurn(threadId: string, turnId?: string): Promise<JsonObject>
  idleThreadForTurn?(threadId: string, cwd: string): Promise<ThreadResponse | undefined>
  getActiveTurnId(threadId: string): string | undefined
  call<T = unknown>(method: string, params?: unknown): Promise<T>
}

export interface CodexImageInput {
  data: string
  mediaType: string
}

export interface CodexExecutionOptions {
  onlyWhileRunning?: boolean
  deliveryIntent?: "queue" | "steer" | "restart"
  commandId?: string
  message?: string
  images?: CodexImageInput[]
  cwd: string
  permissions?: PermissionsConfig
  model?: string
  effort?: string
  contextWindowTokens?: number | null
  fastMode?: boolean
  serviceTier?: string
  subagentTier?: string
  beforeFirstTurn?: (identity: { sessionId?: string; cwd: string; nativeWorktree?: boolean }) => Promise<void>
  reloadContextWindow?: boolean
  excludeTurns?: boolean
  curiousMode?: ActiveCuriosity
  automaticHandoff?: boolean
  onThreadReady?: (response: ThreadResponse) => void | Promise<void>
}

export interface CodexThreadIdentity {
  sessionId: string
  fileName: string
  filePath: string
}

/** The model, effort and speed a turn started with: what the send named, else what the thread reported. */
export interface CodexTurnModel {
  model?: string
  effort?: string
  fastMode?: boolean
  serviceTier?: string
}

export type CodexContinuationResult =
  | { action: "started"; threadId: string; turnId: string; turnModel: CodexTurnModel }
  | { action: "steered"; threadId: string; turnId: string }
  | { action: "busy"; threadId: string; turnId?: string }

type ApprovalPolicy = "on-request" | "never"
type SandboxMode = "workspace-write" | "read-only" | "danger-full-access"

export interface CodexAccessSettings {
  approvalPolicy: ApprovalPolicy
  sandbox: SandboxMode
  approvalsReviewer: "user" | "auto_review"
}

class CodexCompatibilityUnavailableError extends Error {
  constructor(error: unknown) {
    super(error instanceof Error ? error.message : String(error), { cause: error })
    this.name = "CodexCompatibilityUnavailableError"
  }
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined
}

/** Translate Cogpit's access picker into Codex's native thread policy. */
export function buildCodexAccessSettings(
  permissions?: PermissionsConfig,
): CodexAccessSettings {
  switch (permissions?.mode) {
    case "bypassPermissions":
      return { approvalPolicy: "on-request", sandbox: "danger-full-access", approvalsReviewer: "auto_review" }
    case "neverAskFullAccess":
      return { approvalPolicy: "never", sandbox: "danger-full-access", approvalsReviewer: "user" }
    case "plan":
      return { approvalPolicy: "never", sandbox: "read-only", approvalsReviewer: "user" }
    case "auto":
      return { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "auto_review" }
    default:
      return { approvalPolicy: "on-request", sandbox: "workspace-write", approvalsReviewer: "user" }
  }
}

function sandboxPolicy(mode: SandboxMode): JsonObject {
  if (mode === "danger-full-access") return { type: "dangerFullAccess" }
  if (mode === "read-only") return { type: "readOnly", networkAccess: false }
  return {
    type: "workspaceWrite",
    writableRoots: [],
    networkAccess: false,
    excludeTmpdirEnvVar: false,
    excludeSlashTmp: false,
  }
}

/**
 * The tier a fast-mode request asks this connection for. `null` clears a tier
 * the thread already carries; `undefined` leaves it untouched.
 *
 * The value comes from the descriptor, which records that this transport and a
 * spawned `codex exec` were given different spellings for the same request.
 */
function serviceTier(fastMode: boolean | undefined): string | null | undefined {
  if (fastMode === true) return descriptorFor("codex").serviceTier?.appServerValue ?? null
  if (fastMode === false) return null
  return undefined
}

export function buildCodexUserInput(
  message?: string,
  images?: CodexImageInput[],
): UserInput[] {
  const input: UserInput[] = []
  if (message?.trim()) {
    input.push({ type: "text", text: message, text_elements: [] })
  }
  for (const image of Array.isArray(images) ? images : []) {
    if (!image || typeof image.data !== "string" || !image.data) continue
    const mediaType = nonEmpty(image.mediaType) ?? "image/png"
    const url = image.data.startsWith("data:")
      ? image.data
      : `data:${mediaType};base64,${image.data}`
    input.push({ type: "image", url })
  }
  return input
}

// The spawn tool takes a tier per call. Setting the thread tier would also speed up the parent.
export function subagentSpeedInstruction(tier: string): string {
  if (!tier) return "The user reset subagent speed. Omit service_tier when spawning agents unless explicitly requested."
  return 'This replaces earlier subagent speed preferences. The user selected service_tier="' + tier + '" for new subagents. When using spawn_agent, pass that service_tier explicitly if supported by the child model. This preference does not request delegation or a model change.'
}

async function threadSettings(client: CodexExecutionClient, options: CodexExecutionOptions, sessionId?: string): Promise<JsonObject> {
  const settings: JsonObject = { cwd: options.cwd }
  if (!sessionId || options.permissions) {
    Object.assign(settings, buildCodexAccessSettings(options.permissions))
    if (process.env.COGPIT_QCODE_GRANTS) settings.approvalsReviewer = "user"
  }
  const model = nonEmpty(options.model)
  if (model) settings.model = model
  const tier = options.serviceTier === undefined ? serviceTier(options.fastMode) : options.serviceTier || null
  if (tier !== undefined) settings.serviceTier = tier
  const [sessionConfig, instructions] = await Promise.all([
    codexSessionConfig(client, options.cwd, sessionId),
    pluginSkillContext(options.cwd),
  ])
  const config: JsonObject = { ...sessionConfig }
  if (options.subagentTier) {
    config["features.multi_agent_v2.enabled"] = true
    config["features.multi_agent_v2.expose_spawn_agent_service_tier"] = true
  }
  if (options.automaticHandoff !== undefined) config["features.step_model_switching"] = true
  if (instructions) config.developer_instructions = [config.developer_instructions, instructions].filter(Boolean).join("\n\n")
  if (options.automaticHandoff) config.developer_instructions = withRefusalInstruction(String(config.developer_instructions ?? ""), true)
  if (options.contextWindowTokens != null) {
    config.model_context_window = options.contextWindowTokens
  }
  if (Object.keys(config).length > 0 || options.reloadContextWindow) settings.config = config
  return settings
}

function startedTurnModel(options: CodexExecutionOptions, thread: ThreadResponse): CodexTurnModel {
  const model = nonEmpty(options.model) ?? nonEmpty(thread.model)
  const effort = nonEmpty(options.effort) ?? nonEmpty(thread.reasoningEffort)
  const tier = options.serviceTier !== undefined ? options.serviceTier || null : options.fastMode !== undefined ? serviceTier(options.fastMode) : thread.serviceTier
  const fastMode = typeof tier === "string" ? tier === serviceTier(true) : tier === null ? false : undefined
  return {
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(fastMode !== undefined ? { fastMode } : {}),
    ...(options.serviceTier !== undefined || typeof tier === "string" && tier !== serviceTier(true) ? { serviceTier: typeof tier === "string" ? tier : "" } : {}),
  }
}

function turnSettings(options: CodexExecutionOptions, isResume = false): JsonObject {
  const settings: JsonObject = { cwd: options.cwd }
  // Resumed threads retain their original developer instructions. Send the current choice with the turn.
  if (options.subagentTier !== undefined) {
    settings.additionalContext = { subagent_speed: { kind: "application", value: subagentSpeedInstruction(options.subagentTier) } }
  }
  if (!isResume || options.permissions) {
    const access = buildCodexAccessSettings(options.permissions)
    settings.approvalPolicy = access.approvalPolicy
    settings.approvalsReviewer = access.approvalsReviewer
    settings.sandboxPolicy = sandboxPolicy(access.sandbox)
  }
  const model = nonEmpty(options.model)
  const effort = nonEmpty(options.effort)
  const tier = options.serviceTier === undefined ? serviceTier(options.fastMode) : options.serviceTier || null
  if (model) settings.model = model
  if (effort) settings.effort = effort
  if (tier !== undefined) settings.serviceTier = tier
  return settings
}

function activeTurnFromThread(thread: CodexThread): string | undefined {
  const turns = Array.isArray(thread.turns) ? thread.turns : []
  for (let index = turns.length - 1; index >= 0; index--) {
    const turn = turns[index]
    if (
      turn
      && typeof turn === "object"
      && typeof turn.id === "string"
      && turn.status === "inProgress"
    ) {
      return turn.id
    }
  }
  return undefined
}

function isInitializationUnavailable(error: unknown): boolean {
  if (error instanceof CodexAppServerRpcError) return error.code === -32601
  if (error instanceof CodexAppServerError) return true
  if (typeof error !== "object" || error === null) return false
  const code = "code" in error ? String(error.code) : ""
  const message = "message" in error ? String(error.message) : ""
  return code === "ENOENT"
    || /app-server.*(?:unavailable|not found|unknown|unsupported|exited|failed|timed out)/i.test(message)
}

async function ensureCodexAppServer(client: CodexExecutionClient): Promise<void> {
  try {
    await client.start()
  } catch (error) {
    if (isInitializationUnavailable(error)) {
      throw new CodexCompatibilityUnavailableError(error)
    }
    throw error
  }
}

export async function startCodexExecution(
  client: CodexExecutionClient,
  options: CodexExecutionOptions,
  onThreadStarted?: (threadId: string) => void,
): Promise<{ thread: CodexThread; turnId: string; turnModel: CodexTurnModel }> {
  await ensureCodexAppServer(client)
  const input = buildCodexUserInput(options.message, options.images)
  const response = await client.startThread(await threadSettings(client, options))
  await options.onThreadReady?.(response)
  onThreadStarted?.(response.thread.id)
  await options.beforeFirstTurn?.({ sessionId: response.thread.id, cwd: typeof response.thread.cwd === "string" ? response.thread.cwd : options.cwd })
  if (options.curiousMode) await setCuriousPreference(client, response.thread.id, options.curiousMode, true)
  const turn = await client.startTurn({
    threadId: response.thread.id,
    input,
    ...(options.commandId ? { clientUserMessageId: options.commandId } : {}),
    ...turnSettings(options),
  })
  return { thread: response.thread, turnId: turn.turn.id, turnModel: startedTurnModel(options, response) }
}

export async function resumeCodexContext(client: CodexExecutionClient, threadId: string, options: CodexExecutionOptions): Promise<ThreadResponse> {
  await ensureCodexAppServer(client)
  if (options.reloadContextWindow && !client.getActiveTurnId(threadId)) await client.call("thread/unsubscribe", { threadId })
  const resumed = await client.resumeThread(threadId, {
    ...await threadSettings(client, options, threadId),
    ...(options.excludeTurns ? { excludeTurns: true } : {}),
  })
  await options.onThreadReady?.(resumed)
  return resumed
}

export async function continueCodexExecution(
  client: CodexExecutionClient,
  threadId: string,
  options: CodexExecutionOptions,
): Promise<CodexContinuationResult> {
  await ensureCodexAppServer(client)
  const input = buildCodexUserInput(options.message, options.images)
  const knownTurnId = client.getActiveTurnId(threadId)

  if (knownTurnId) {
    if (options.deliveryIntent === "queue") return { action: "busy", threadId, turnId: knownTurnId }
    const steered = await client.steerTurn(threadId, input, knownTurnId)
    return { action: "steered", threadId, turnId: steered.turnId }
  }

  if (options.onlyWhileRunning) return { action: "busy", threadId }

  // The timeline is read separately. Hydrating every past tool result here can
  // transfer hundreds of megabytes just to decide whether to start or steer.
  const idle = options.reloadContextWindow ? undefined : await client.idleThreadForTurn?.(threadId, options.cwd)
  const resumed = idle ?? await resumeCodexContext(client, threadId, { ...options, excludeTurns: true })
  if (idle) await options.onThreadReady?.(idle)
  const resumedThreadId = resumed.thread.id || threadId
  let activeTurnId = client.getActiveTurnId(resumedThreadId)
    ?? activeTurnFromThread(resumed.thread)

  const status = resumed.thread.status
  if (!activeTurnId && status && typeof status === "object" && "type" in status && status.type === "active") {
    let turns: unknown
    try {
      const page = await client.call<{ data: unknown }>("thread/turns/list", {
        threadId: resumedThreadId, limit: 1, sortDirection: "desc", itemsView: "notLoaded",
      })
      turns = page.data
    } catch (error) {
      if (!(error instanceof CodexAppServerRpcError) || error.code !== -32601) throw error
      const current = await client.call<ThreadResponse>("thread/read", { threadId: resumedThreadId, includeTurns: true })
      turns = current.thread.turns
    }
    activeTurnId = client.getActiveTurnId(resumedThreadId) ?? activeTurnFromThread({ id: resumedThreadId, turns })
  }

  if (activeTurnId) {
    if (options.deliveryIntent === "queue") return { action: "busy", threadId: resumedThreadId, turnId: activeTurnId }
    const steered = await client.steerTurn(resumedThreadId, input, activeTurnId)
    return {
      action: "steered",
      threadId: resumedThreadId,
      turnId: steered.turnId,
    }
  }

  const turn = await client.startTurn({
    threadId: resumedThreadId,
    input,
    ...(options.commandId ? { clientUserMessageId: options.commandId } : {}),
    ...turnSettings(options, true),
  })
  return {
    action: "started",
    threadId: resumedThreadId,
    turnId: turn.turn.id,
    turnModel: startedTurnModel(options, resumed),
  }
}

/** Return a browser-safe nested filename only for rollout paths in CODEX_HOME. */
export function getCodexThreadIdentity(
  thread: CodexThread,
  sessionsDir = storeFor("codex").sessionsRoot() ?? "",
): CodexThreadIdentity | null {
  const threadPath = typeof thread.path === "string" ? thread.path : ""
  if (!thread.id || !threadPath || !isAbsolute(threadPath)) return null

  const root = resolve(sessionsDir)
  const filePath = resolve(threadPath)
  const fileName = uncompressedTranscriptName(relative(root, filePath))
  if (
    !fileName
    || fileName === ".."
    || fileName.startsWith(`..${sep}`)
    || isAbsolute(fileName)
    || !fileName.endsWith(".jsonl")
  ) {
    return null
  }

  return {
    sessionId: thread.id,
    fileName: fileName.split(sep).join("/"),
    filePath,
  }
}

export function isCodexAppServerUnavailable(error: unknown): boolean {
  if (error instanceof CodexCompatibilityUnavailableError) return true
  if (error instanceof CodexAppServerRpcError) return error.code === -32601
  if (typeof error !== "object" || error === null) return false
  const code = "code" in error ? String(error.code) : ""
  return code === "ENOENT"
}
