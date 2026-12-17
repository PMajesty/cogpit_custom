import { readSessionConfig, sessionConfigKey, updateSessionConfig } from "./sessionConfigStore"
import { accountSwitchHistory, currentAccountRollout } from "../agents/accountSwitchHistory"
import { nativeBinding } from "../agents/nativeBindings"
import type { IncomingMessage } from "node:http"
import { AGENT_KINDS, descriptorFor, type AgentKind } from "../../shared/session/agent-descriptors"
import { parseSession } from "../../shared/session/parser"
import { instanceDirName, splitInstanceSessionId } from "../../shared/session/instances"
import { type ImageAttachment, runtimeFor, resolveSessionAgent } from "../agents/runtimes"
import { accessLevelOf, startTurn } from "../edition"
import { accessAtLeast } from "../../shared/contracts/sessionAccess"
import { commandScope } from "./durableSend"
import { storeForPath } from "../agents"
import { configuredModelProvider, isNativeAccount, providerInstance, requireNativeAccount } from "../agents/instanceConfigurations"
import { readHeadLines } from "../agents/transcriptHead"
import { continuationContext, historyBudget } from "../agents/continuationContext"
import { withConversationHistory } from "../../shared/session/composerContext"
import { curiosityLevel } from "../../shared/curiousMode"
import { orchestrationStore } from "../orchestration/storage"
import { fingerprint, OrchestrationError } from "../orchestration/store"

const activeTransitions = new Set<string>()

export interface TransitionInput {
  sessionId: string
  commandId: string
  expectedRevision: number
  mode: "resume" | "handoff" | "switch-account" | "continue"
  agent: AgentKind
  instanceId?: string
  targetSessionId?: string
  message?: string
  images?: ImageAttachment[]
  model?: string
  effort?: string
}

async function workingDirectory(file: string) {
  const identity = await storeForPath(file)?.readIdentity(file)
  return identity?.cwd || parseSession((await readHeadLines(file, 128 * 1024)).join("\n")).cwd
}

async function continuationSettings(input: TransitionInput) {
  const level = curiosityLevel((await readSessionConfig(sessionConfigKey(input.sessionId))).curiousMode)
  return {
    ...(input.model && { model: input.model }),
    ...(input.effort && { effort: input.effort }),
    ...(level && level !== "off" && { curiousMode: level }),
  }
}

export interface TransitionResolution { sessionId: string; commandId: string; targetSessionId?: string; confirmNotCreated?: boolean }
async function authorized(req: IncomingMessage, sessionId: string) {
  const level = await accessLevelOf(req, sessionId)
  if (!level || !accessAtLeast(level, "interact")) throw new OrchestrationError(403, "Session access is required for this transition")
}
export async function transitionConversation(req: IncomingMessage, input: TransitionInput) {
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(input.commandId) || !AGENT_KINDS.includes(input.agent) || !Number.isSafeInteger(input.expectedRevision) || !["resume", "handoff", "switch-account", "continue"].includes(input.mode)) throw new OrchestrationError(400, "Choose a transition policy and a stable commandId")
  await authorized(req, input.sessionId)
  const source = await resolveSessionAgent(input.sessionId)
  const store = orchestrationStore()
  const native = splitInstanceSessionId(input.sessionId)
  const sourceBinding = await nativeBinding(input.sessionId, source.kind, source.filePath)
  const conversation = store.ensureConversation(sourceBinding)
  const scope = commandScope(req)
  // A native switch only attaches an existing thread. A retry can safely finish
  // its reservation after a dropped connection or a host restart.
  if (input.mode === "switch-account") {
    const pending = store.pendingTransition(conversation.id, scope)
    const previous = pending && store.operation(scope, `transition-${pending.id}`)
    if (previous && pending && fingerprint({ ...input, commandId: pending.id }) === previous.fingerprint) input = { ...input, commandId: pending.id }
  }
  const id = `transition-${input.commandId}`
  const old = store.operation(scope, id)
  if (old) {
    if (old.fingerprint !== fingerprint(input)) throw new OrchestrationError(409, "commandId was reused for a different handoff")
    if (old.result) {
      await authorized(req, conversation.binding.sessionId)
      if (input.mode === "switch-account" && typeof old.result === "object" && "mode" in old.result && old.result.mode === "cancelled") throw new OrchestrationError(409, "Previous switch did not finish. Retry the account switch.")
      return old.result
    }
    if (input.mode !== "switch-account") throw new OrchestrationError(409, "Handoff delivery is uncertain; inspect native history before resolving it")
  }
  if (conversation.binding.sessionId !== input.sessionId) throw new OrchestrationError(409, "Open the conversation’s current session before changing providers")
  const currentRuntime = runtimeFor(source.kind, source.instanceId)
  function requireIdle() {
    const activity = currentRuntime.activity(input.sessionId)
    if (activity.running) throw new OrchestrationError(409, "Interrupt or finish the active turn before switching providers")
    if (input.mode !== "resume" && activity.agentsRunning) throw new OrchestrationError(409, "Wait for this session’s active agents to finish")
  }
  requireIdle()
  if (input.mode === "switch-account") {
    const targetInstance = input.instanceId
    if (typeof targetInstance !== "string" || !targetInstance) throw new OrchestrationError(400, "Select an account for this chat")
    const release = currentRuntime.threadControl?.releaseAccountThread
    const target = runtimeFor(input.agent, targetInstance)
    const open = target.threadControl?.openAccountThread
    if (source.kind !== input.agent || !release || !open || targetInstance === native.instanceId) throw new OrchestrationError(400, "Choose another account for this agent")
    await Promise.all([native.instanceId, targetInstance].map(id => requireNativeAccount(input.agent, id)))
    const history = await accountSwitchHistory(sourceBinding, targetInstance)
    const targetId = history.binding.sessionId
    await authorized(req, targetId)
    const existing = store.findConversation(history.binding)
    const previouslyBound = existing?.id === conversation.id
    if (target.activity(targetId).running) throw new OrchestrationError(409, "The target thread is busy")
    if (activeTransitions.has(conversation.id)) throw new OrchestrationError(409, "Account switch already in progress")
    store.beginTransition(scope, id, fingerprint(input), { input }, conversation.id, input.expectedRevision, history.binding)
    activeTransitions.add(conversation.id)
    try {
      await history.attach(previouslyBound)
      await release(input.sessionId)
      // Starting the target account's native connection initializes its goal database.
      await target.threadControl!.getGoal(targetId)
      history.syncGoal(previouslyBound)
      const preferences = await readSessionConfig(sessionConfigKey(input.sessionId))
      await updateSessionConfig(sessionConfigKey(targetId), () => Object.fromEntries(
        ["model", "effort", "contextWindowTokens", "fastMode", "serviceTier", "subagentTier", "curiousMode", "curiousModePending"].map(key => [key, preferences[key] ?? null]),
      ))
      await open(targetId, history.binding.filePath)
      return store.completeTransition(scope, id, conversation.id, input.expectedRevision, history.binding, { mode: input.mode, sessionId: targetId, dirName: history.dirName, fileName: history.fileName })
    } catch (error) {
      store.abandonTransition(scope, id, conversation.id)
      throw error
    } finally { activeTransitions.delete(conversation.id) }
  }
  if (input.mode === "resume") {
    const targetId = input.targetSessionId || input.sessionId
    await authorized(req, targetId)
    const target = await resolveSessionAgent(targetId)
    if ((target.instanceId ?? "default") !== native.instanceId || target.kind !== source.kind || (target.instanceId ?? "default") !== (input.instanceId ?? native.instanceId) || input.agent !== source.kind) throw new OrchestrationError(409, "Native resume requires the same provider and account. Choose context handoff for a different account.")
    const binding = await nativeBinding(targetId, target.kind, target.filePath)
    store.beginTransition(scope, id, fingerprint(input), { input }, conversation.id, input.expectedRevision)
    return store.completeTransition(scope, id, conversation.id, input.expectedRevision, binding, { mode: input.mode })
  }
  const continuing = input.mode === "continue"
  if (typeof input.message !== "string" || !input.message.trim() || input.message.length > (continuing ? 128_000 : 24_000)) {
    throw new OrchestrationError(400, continuing ? "Enter a message up to 128,000 characters" : "Review a non-empty transfer package of up to 24,000 characters")
  }
  if (continuing && [input.model, input.effort].some(value => value !== undefined && (typeof value !== "string" || value.length > 256 || /[\r\n\0]/.test(value)))) {
    throw new OrchestrationError(400, "Choose a valid model and effort")
  }
  if ((input.instanceId ?? "default") === native.instanceId && input.agent === source.kind) {
    throw new OrchestrationError(400, "Choose a different connection for this transfer")
  }
  const images = input.images
  if (images !== undefined && (!Array.isArray(images) || images.length > 4 || images.some((image) => !image || !["image/png", "image/jpeg", "image/webp", "image/gif"].includes(image.mediaType) || typeof image.data !== "string" || !image.data.length || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.data)) || images.reduce((length, image) => length + image.data.length, 0) > 4_000_000)) {
    throw new OrchestrationError(400, "Choose up to four images with a combined size of at most 3 MB")
  }
  if (images?.length && !descriptorFor(input.agent).capabilities.imageInput) throw new OrchestrationError(400, "This destination does not accept images")
  const instanceId = input.instanceId ?? "default"
  // Old pickers include a message in "continue". Converting it to a switch would drop that message.
  if (continuing && source.kind === input.agent && descriptorFor(input.agent).capabilities.nativeAccountSwitch &&
      await isNativeAccount(source.kind, native.instanceId) && await isNativeAccount(input.agent, instanceId)) {
    throw new OrchestrationError(409, "Reload Cogpit and select the account again to stay in this chat. Your message has not been sent.")
  }
  const targetRuntime = runtimeFor(input.agent, instanceId)
  const file = await currentAccountRollout(sourceBinding)
  if (!file) throw new OrchestrationError(404, "Session history is unavailable")
  const cwd = await workingDirectory(file)
  if (!cwd) throw new OrchestrationError(400, "The source session has no working directory")
  let message = input.message
  const settings = continuing ? await continuationSettings(input) : {}
  if (continuing) {
    const provider = instanceId === "default" ? null : await configuredModelProvider(providerInstance(instanceId))
    const limits = provider?.modelLimits?.[input.model ?? ""]
    const budget = historyBudget(message, limits && Math.min(limits.window, limits.autoCompact ?? Infinity))
    if (budget < 1024) throw new OrchestrationError(400, "Shorten this message to leave room for recent chat history")
    const recent = await continuationContext(file, budget, async sessionId => !!await accessLevelOf(req, sessionId))
    if (!recent) throw new OrchestrationError(409, "No recent chat text could be read. Your message has not been sent.")
    message = withConversationHistory(recent, message)
    requireIdle()
  }
  const operation = store.beginTransition(scope, id, fingerprint(input), { input, cwd }, conversation.id, input.expectedRevision)
  if (!operation.fresh) {
    if (operation.result) return operation.result
    throw new OrchestrationError(409, "Handoff delivery is uncertain. Inspect provider history before starting another handoff.")
  }
  activeTransitions.add(conversation.id)
  try {
    const started = await startTurn(req, Date.now(), targetRuntime, {
      dirName: instanceDirName(instanceId, descriptorFor(input.agent).dirName.encode(cwd)),
      cwd, message, ...settings, ...(images?.length ? { images } : {}),
      onSessionId: sessionId => store.recordOperationIdentity(scope, id, sessionId),
    })
    if (continuing) await updateSessionConfig(sessionConfigKey(started.sessionId), () => settings)
    return store.completeTransition(scope, id, conversation.id, input.expectedRevision, await nativeBinding(started.sessionId, input.agent, started.filePath, cwd), { mode: input.mode, dirName: started.dirName, fileName: started.fileName, sessionId: started.sessionId })
  } finally { activeTransitions.delete(conversation.id) }
}

export async function resolveConversationTransition(req: IncomingMessage, resolution: TransitionResolution) {
  await authorized(req, resolution.sessionId)
  const source = await resolveSessionAgent(resolution.sessionId)
  const store = orchestrationStore()
  const conversation = store.ensureConversation(await nativeBinding(resolution.sessionId, source.kind, source.filePath))
  await authorized(req, conversation.binding.sessionId)
  const scope = commandScope(req)
  const id = `transition-${resolution.commandId}`
  const operation = store.operation(scope, id)
  if (!operation) throw new OrchestrationError(404, "Handoff receipt not found")
  if (operation.result) return operation.result
  const input = operation.input.input as TransitionInput
  if (input.sessionId !== resolution.sessionId || store.pendingTransition(conversation.id, scope)?.id !== resolution.commandId) throw new OrchestrationError(409, "This handoff does not belong to the current conversation")
  if (activeTransitions.has(conversation.id)) throw new OrchestrationError(409, "Wait for the connection switch to finish")
  if (input.mode === "switch-account" && (!resolution.confirmNotCreated || resolution.targetSessionId)) {
    throw new OrchestrationError(409, "Retry the account switch to verify the native history before attaching it")
  }
  if (resolution.confirmNotCreated === true && !resolution.targetSessionId) return store.abandonTransition(scope, id, conversation.id)
  const targetId = resolution.targetSessionId || String(operation.input.createdSessionId || "")
  if (!targetId) throw new OrchestrationError(400, "Supply the native session you found, or confirm that no session was created after inspecting history")
  await authorized(req, targetId)
  const target = await resolveSessionAgent(targetId)
  if (target.kind !== input.agent || (target.instanceId ?? "default") !== (input.instanceId ?? "default")) throw new OrchestrationError(409, "The recovered session must use the chosen provider and account")
  if (!target.filePath) throw new OrchestrationError(404, "Recovered native history is unavailable")
  const runtime = runtimeFor(target.kind, target.instanceId)
  if (runtime.activity(targetId).running) throw new OrchestrationError(409, "Wait for the recovered session to finish before attaching it")
  const cwd = await workingDirectory(target.filePath)
  const descriptor = descriptorFor(target.kind)
  const address = await storeForPath(target.filePath)?.sessionAddress(target.filePath) ?? {
    dirName: instanceDirName(target.instanceId ?? "default", descriptor.dirName.encode(cwd || "")),
    fileName: descriptor.sessionFile.name(splitInstanceSessionId(targetId).nativeId),
  }
  if (input.mode === "continue") {
    const settings = await continuationSettings(input)
    await updateSessionConfig(sessionConfigKey(targetId), () => settings)
  }
  return store.completeTransition(scope, id, conversation.id, input.expectedRevision,
    await nativeBinding(targetId, target.kind, target.filePath, cwd), { mode: input.mode, sessionId: targetId, ...address })
}
