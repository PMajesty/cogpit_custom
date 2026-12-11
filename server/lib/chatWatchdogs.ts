import { createHash, randomUUID } from "node:crypto"
import type { IncomingMessage } from "node:http"
import type { ChatWatchdog } from "../../shared/contracts/watchdogs"
import { descriptorFor } from "../../shared/session/agent-descriptors"
import type { ExecutionTarget, TriggerOccurrence, TriggerRecord } from "../../shared/contracts/triggers"
import { registerTriggerDeliveryGuard } from "../orchestration/deliveryGuards"
import { orchestrationStore } from "../orchestration/storage"
import { OrchestrationError, type OrchestrationStore } from "../orchestration/store"
import { commandScope } from "./durableSend"
import { queueContext } from "./sessionQueue"
import { readArchive } from "./sessionArchive"
import { issueExecutionGrant, revokeExecutionGrant, unattendedSupport } from "./triggers/authority"
import { registerTriggerHandler, triggerScheduler } from "./triggers/runner"

const KIND = "chat-watchdog"
interface Definition extends Record<string, unknown> {
  target: ExecutionTarget & { sessionId: string }
  conversationId: string
  minutes: number
  message: string
  filePath?: string
}
const definition = (record: TriggerRecord) => record.data as Definition

export function watchedChats(req: IncomingMessage) {
  const counts = new Map<string, number>()
  for (const record of orchestrationStore().triggers(commandScope(req), KIND)) {
    if (record.state !== "active" || record.nextDueAt === null) continue
    const { sessionId } = definition(record).target
    counts.set(sessionId, (counts.get(sessionId) ?? 0) + 1)
  }
  return Array.from(counts, ([sessionId, count]) => ({ sessionId, count }))
}

export function listWatchdogs(req: IncomingMessage, sessionId: string): ChatWatchdog[] {
  const store = orchestrationStore()
  return store.triggers(commandScope(req), KIND).filter(record => definition(record).target.sessionId === sessionId).map(record => {
    const { message, minutes } = definition(record)
    const run = store.occurrences(record.scope, record.id, { limit: 1 })[0]
    return { id: record.id, message, minutes, nextDueAt: record.nextDueAt,
      latest: run && { state: run.command?.state ?? run.state, reason: run.command?.error ?? run.reason } }
  })
}

export async function updateWatchdogs(req: IncomingMessage, sessionId: string, input: Record<string, unknown>, retryKey?: string) {
  const store = orchestrationStore()
  const scope = commandScope(req)
  if (input.action === "add") {
    const { minutes } = input
    const message = typeof input.message === "string" ? input.message.trim() : ""
    if (typeof minutes !== "number" || !Number.isSafeInteger(minutes) || minutes < 1 || minutes > 525600 || !message || message.length > 16000)
      throw new OrchestrationError(400, "Enter 1–525600 whole minutes and an instruction of up to 16000 characters")
    const id = "watch-" + (retryKey ? createHash("sha256").update(JSON.stringify([sessionId, retryKey])).digest("hex").slice(0, 32) : randomUUID())
    const existing = store.trigger(scope, id)
    if (existing) {
      if (existing.data.message !== message || existing.data.minutes !== minutes) throw new OrchestrationError(409, "Watchdog request already used")
      return listWatchdogs(req, sessionId)
    }
    if (unattendedSupport() === "none") throw new OrchestrationError(403, "This account cannot schedule unattended messages")
    const { conversation } = await queueContext(sessionId, req)
    const { binding, revision } = conversation
    if (binding.sessionId !== sessionId) throw new OrchestrationError(409, "Open the current session to add a watchdog")
    const target = { agent: binding.agent, instanceId: binding.instanceId, sessionId, bindingRevision: revision }
    const grant = await issueExecutionGrant(req, { actions: ["session.send"], target, label: "Chat watchdog" }, scope)
    try {
      store.putTrigger(scope, { id, kind: KIND, state: "active", grant: { grantId: grant.id, revision: grant.revision }, nextDueAt: Date.now() + minutes * 60000,
        data: { conversationId: conversation.id, filePath: binding.filePath ?? undefined, target, minutes, message } })
    } catch (error) {
      await revokeExecutionGrant(grant.id, "Watchdog creation did not finish")
      throw error
    }
    triggerScheduler()
  } else if (input.action === "remove") {
    const record = typeof input.id === "string" && store.trigger(scope, input.id)
    if (!record || record.kind !== KIND || definition(record).target.sessionId !== sessionId) throw new OrchestrationError(404, "Watchdog not found in this chat")
    for (const run of store.openOccurrences(scope, record.id)) {
      if (run.command && ["queued", "held"].includes(run.command.state)) store.cancelOccurrence(scope, run.id, "Chat watchdog removed")
    }
    store.deleteTrigger(scope, record.id)
    if (record.grant) await revokeExecutionGrant(record.grant.grantId, "Chat watchdog removed")
  } else throw new OrchestrationError(400, "Unknown watchdog action")
  return listWatchdogs(req, sessionId)
}

export function recordDueWatchdogs(store: OrchestrationStore, now = Date.now()) {
  for (const record of store.dueTriggers(KIND)) {
    const data = definition(record)
    const due = record.nextDueAt!
    if (!store.openOccurrences(record.scope, record.id).length) {
      store.recordOccurrence(record.scope, { triggerId: record.id, kind: KIND, key: String(due), dueAt: due, action: "session.send", grant: record.grant, guarded: true, request: {} })
    }
    const interval = data.minutes * 60000
    const elapsed = Math.max(0, now - due)
    store.setTriggerDue(record.scope, record.id, record.revision, due + (1 + Math.floor(elapsed / interval)) * interval)
  }
}

async function activeDefinition(run: TriggerOccurrence) {
  const archive = await readArchive()
  const store = orchestrationStore()
  const record = store.trigger(run.scope, run.triggerId)
  if (!record || record.kind !== KIND) return null
  const data = definition(record)
  const conversation = store.conversation(data.conversationId)
  if (!conversation || conversation.revision !== data.target.bindingRevision || conversation.binding.sessionId !== data.target.sessionId || archive.archived.has(data.target.sessionId)) return null
  return data
}

export function initializeChatWatchdogs() {
  const reason = "The watchdog was removed, its chat was archived, or the session binding changed"
  registerTriggerDeliveryGuard(KIND, async run => await activeDefinition(run) ? { allow: true } : { allow: false, disposition: "cancelled", reason })
  registerTriggerHandler(KIND, {
    record: store => recordDueWatchdogs(store),
    async prepare(run) {
      const data = await activeDefinition(run)
      if (!data) return { skip: reason }
      const intent = descriptorFor(data.target.agent).capabilities.midTurnSteering ? "steer" : "queue"
      return { action: "session.send", target: data.target, intent, request: { filePath: data.filePath, message: `[Chat watchdog · every ${data.minutes} min]\n${data.message}` } }
    },
  })
}
