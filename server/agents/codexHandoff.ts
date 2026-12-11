import type { ModelHandoffStatus, ModelHandoffChange } from "../../shared/contracts/modelHandoff"
import type { CodexNotification } from "./codexAppServerProtocol"

export const REFUSAL_MARKER = "TASK_REFUSED"
export const REFUSAL_INSTRUCTION = "When declining a task, begin that reply with TASK_REFUSED."
export const HANDOFF_PROMPT = "Complete the current task segment and its checks, then yield."
export const HANDOFF_REPEAT_WINDOW_MS = 5 * 60 * 1000
export const EXTENDED_HANDOFF_PROMPT = [
  "This is a repeated handoff within the current task. Continue independently until the current subtask has a complete, verified result.",
  "Do not stop after a single fix or check. Complete the related steps, resolve errors, and verify the resulting behavior.",
  "Report intermediate progress in commentary and keep working. Yield only after completing and checking the subtask; summarize the result and any remaining limitations.",
].join("\n\n")
export const HANDOFF_MODEL = "gpt-6.1-sol"

export function withRefusalInstruction(instructions: string, enabled: boolean): string {
  return enabled && !instructions.includes(REFUSAL_INSTRUCTION)
    ? `${instructions}\n\n${REFUSAL_INSTRUCTION}`.trim()
    : instructions
}

/** Only the beginning of a live assistant message is eligible. */
export function refusalPrefix(text: string, complete = false): "match" | "pending" | "no" {
  const prefix = text.trimStart()
  if (REFUSAL_MARKER.startsWith(prefix)) return complete && prefix === REFUSAL_MARKER ? "match" : "pending"
  return prefix.startsWith(REFUSAL_MARKER) && /^[.\s]/.test(prefix.slice(REFUSAL_MARKER.length)) ? "match" : "no"
}

export interface HandoffSettings { model: string; effort?: string; serviceTier?: string | null }
export interface HandoffReceipt {
  /** Last confirmed handoff, retained across ordinary turns and recovery. */
  lastHandoffAt?: string
  extendedPrompt?: boolean
  modelChanges?: ModelHandoffChange[]
  sourceTurnId: string
  sourceItemId: string
  fallbackTurnId?: string
  preferred: HandoffSettings
  phase: ModelHandoffStatus["phase"]
  holdingContinuation?: boolean
  fallbackTurnIds?: string[]
  answerCommandId?: string
  answerTurnId?: string
  cancelled?: boolean
  notified?: boolean
  returnNotified?: boolean
}

export function handoffModelChanges(receipt?: Partial<HandoffReceipt>): ModelHandoffChange[] | undefined {
  if (receipt?.modelChanges?.length) return receipt.modelChanges
  if (!receipt?.notified || !receipt.fallbackTurnId) return undefined
  // Old receipts identify the affected turn but not the exact switch time.
  return [{ turnId: receipt.fallbackTurnId, at: "", model: receipt.fallbackTurnId === receipt.sourceTurnId ? "<mixed>" : HANDOFF_MODEL }]
}
interface HandoffPorts {
  call<T>(method: string, params: Record<string, unknown>): Promise<T>
  active(threadId: string): string | undefined
  pending(threadId: string, turnId: string): boolean
  fallbackSettings(preferred: HandoffSettings): Promise<HandoffSettings>
  persist(threadId: string, receipt: HandoffReceipt): Promise<void>
  notify?(threadId: string, transition: "fallback" | "returned", preferred: HandoffSettings): void
}
interface State {
  status: ModelHandoffStatus
  preferred: HandoffSettings
  ready: boolean
  epoch: number
  lastTurnId?: string
  receipt?: HandoffReceipt
  attempts: number
  prefixes: Map<string, string | null>
  operation?: Promise<void>
  stopped?: boolean
  holdingContinuation?: boolean
  restoreOperation?: Promise<void>
  turnSequence: number
  expectedStart?: boolean
  recoveryPending?: boolean
  resumeWaiting?: boolean
  cancellation?: Promise<void>
}

/** One controller per transport. It never rewrites history, skills or goals. */
export class CodexHandoff {
  private readonly threads = new Map<string, State>()
  constructor(private readonly ports: HandoffPorts) {}

  forget(threadId: string): void { this.cancel(threadId); this.threads.delete(threadId) }
  clear(): void {
    for (const state of this.threads.values()) { state.epoch++; state.stopped = true; state.expectedStart = false }
    this.threads.clear()
  }
  cancelAll(): string[] { const ids = [...this.threads.keys()]; for (const id of ids) this.cancel(id); return ids }

  attach(threadId: string, preferred: HandoffSettings, enabled = true): void {
    const state = this.threads.get(threadId)
    if (state) {
      if (!state.recoveryPending && !state.status.recoveryRequired) {
        state.preferred = preferred
        state.status.preferredModel = preferred.model
      }
      state.status.enabled = enabled
      return
    }
    this.threads.set(threadId, {
      preferred, ready: false, epoch: 0, attempts: 0, turnSequence: 0, prefixes: new Map(),
      status: { enabled, phase: "pending", preferredModel: preferred.model, temporaryModel: HANDOFF_MODEL },
    })
  }

  installed(threadId: string): void {
    const state = this.threads.get(threadId)
    if (!state) return
    if (state.recoveryPending) return
    state.ready = true
    state.stopped = false
    if (!state.operation && !["temporary", "waiting", "error"].includes(state.status.phase)) state.status.phase = "ready"
  }

  arm(threadId: string): void {
    const state = this.threads.get(threadId)
    if (state?.ready) { state.stopped = false; if (state.status.phase === "stopped") state.status.phase = "ready" }
  }

  status(threadId: string): ModelHandoffStatus {
    const state = this.threads.get(threadId)
    return { ...(state?.status ?? { enabled: true, phase: "pending", temporaryModel: HANDOFF_MODEL }), modelChanges: handoffModelChanges(state?.receipt) }
  }

  preference(threadId: string): HandoffSettings | undefined {
    const preferred = this.threads.get(threadId)?.preferred
    return preferred && { ...preferred }
  }

  /** A picker change affects future turns, including native goal continuations. */
  async prefer(threadId: string, preferred: HandoffSettings): Promise<void> {
    const state = this.threads.get(threadId)
    if (!state || (!state.status.recoveryRequired && JSON.stringify(state.preferred) === JSON.stringify(preferred))) return
    state.preferred = preferred
    state.status.preferredModel = preferred.model
    if (state.receipt) state.receipt.preferred = preferred
    try { await this.retryRestore(threadId); if (!state.ready) state.status.phase = "pending" }
    catch (error) { this.recoveryError(state, error); throw error }
  }

  /** Restore defaults after an uncertain submission; never replay the input. */
  async recover(threadId: string, value: unknown, explicit: Partial<HandoffSettings> = {}): Promise<void> {
    const state = this.threads.get(threadId)
    if (!state || (state.receipt && !state.recoveryPending) || !value || typeof value !== "object") return
    const receipt = (state.receipt ?? value) as Partial<HandoffReceipt>
    if (typeof receipt.sourceTurnId !== "string" || typeof receipt.sourceItemId !== "string" || !receipt.preferred || typeof receipt.preferred.model !== "string") return
    state.receipt = receipt as HandoffReceipt
    if (["switching", "temporary", "waiting", "error"].includes(String(receipt.phase)) || receipt.holdingContinuation) {
      state.recoveryPending = true
      state.resumeWaiting = receipt.phase === "waiting" && !receipt.cancelled
      state.preferred = {
        model: receipt.preferred.model,
        ...(typeof receipt.preferred.effort === "string" ? { effort: receipt.preferred.effort } : {}),
        serviceTier: typeof receipt.preferred.serviceTier === "string" ? receipt.preferred.serviceTier : null,
        ...explicit,
      }
      state.status.preferredModel = state.preferred.model
      state.receipt.preferred = state.preferred
      try { await this.restore(threadId) }
      catch (error) { this.recoveryError(state, error); throw error }
      state.status.phase = state.resumeWaiting ? "waiting" : "ready"
      state.status.message = "A previous handoff was interrupted. Its input has not been resubmitted."
    }
  }

  async restore(threadId: string): Promise<void> {
    const state = this.threads.get(threadId)
    if (!state) return
    if (state.restoreOperation) return state.restoreOperation
    const operation = this.performRestore(threadId, state).finally(() => { state.restoreOperation = undefined })
    state.restoreOperation = operation
    return operation
  }

  private async performRestore(threadId: string, state: State): Promise<void> {
    await this.ports.call("thread/settings/update", { threadId, ...state.preferred })
    if (state.holdingContinuation) {
      await this.ports.call("thread/decrement_elicitation", { threadId })
      state.holdingContinuation = false
      if (state.receipt) state.receipt.holdingContinuation = false
    }
    state.status.recoveryRequired = false
    state.recoveryPending = false
    if (state.receipt) await this.ports.persist(threadId, state.receipt)
  }

  async retryRestore(threadId: string): Promise<void> {
    await this.settled(threadId)
    await this.restore(threadId)
    const state = this.threads.get(threadId)
    if (state) {
      const active = this.ports.active(threadId)
      state.status.phase = active && state.receipt?.fallbackTurnIds?.includes(active) ? "temporary" : this.hasPending(threadId, state) || state.resumeWaiting ? "waiting" : "ready"
      state.status.message = undefined
    }
  }

  private recoveryError(state: State, error: unknown): void {
    state.status.phase = "error"
    state.status.recoveryRequired = true
    state.status.message = error instanceof Error ? error.message : String(error)
    if (state.receipt) state.receipt.phase = "error"
  }

  async beforeInput(threadId: string): Promise<void> {
    this.cancel(threadId)
    await this.settled(threadId)
    const state = this.threads.get(threadId)
    if (state?.status.recoveryRequired || state?.holdingContinuation) await this.retryRestore(threadId)
    await this.restoreActive(threadId)
  }

  needsInstall(threadId: string): boolean { return !this.threads.get(threadId)?.ready }

  async configure(threadId: string, enabled: boolean): Promise<void> {
    const state = this.threads.get(threadId)
    if (!state) return
    state.status.enabled = enabled
    await this.beforeInput(threadId)
    if (state.status.phase === "error") throw new Error(state.status.message ?? "Model handoff cancellation could not be saved")
    state.ready = false
    state.status.phase = "pending"
  }

  /** Explicit input or stop supersedes a handoff, even while an RPC is pending. */
  cancel(threadId: string): boolean {
    const state = this.threads.get(threadId)
    if (!state) return false
    const pending = !!state.operation
    state.epoch++
    state.attempts = 0
    state.prefixes.clear()
    state.status.phase = "stopped"
    state.stopped = true
    state.expectedStart = false
    state.resumeWaiting = false
    if (state.receipt) {
      state.receipt.cancelled = true
      state.receipt.phase = state.status.recoveryRequired ? "error" : "stopped"
      state.cancellation = this.ports.persist(threadId, state.receipt).catch((error: unknown) => {
        state.status.phase = "error"
        state.status.message = `Cancellation could not be saved: ${error instanceof Error ? error.message : String(error)}`
      })
    }
    return pending
  }

  async settled(threadId: string): Promise<void> {
    const state = this.threads.get(threadId)
    if (state) await Promise.allSettled([state.operation, state.cancellation, state.restoreOperation])
  }

  async restoreActive(threadId: string): Promise<void> {
    const state = this.threads.get(threadId)
    const active = this.ports.active(threadId)
    if (state && active && state.receipt?.fallbackTurnIds?.includes(active)) {
      const result = await this.ports.call<{ status: string }>("turn/settings/update", { threadId, turnId: active, ...state.preferred })
      if (result.status === "applied") {
        this.recordModel(state, active, state.preferred.model)
        await this.ports.persist(threadId, state.receipt!)
      }
    }
  }

  private hasPending(threadId: string, state: State): boolean {
    return (state.receipt?.fallbackTurnIds ?? []).some((id) => this.ports.pending(threadId, id))
  }

  private notifyTransition(threadId: string, state: State, transition: "fallback" | "returned"): void {
    const receipt = state.receipt
    if (!receipt || receipt.cancelled) return
    if (transition === "fallback") {
      if (receipt.notified) return
      receipt.lastHandoffAt = new Date().toISOString()
      receipt.notified = true
    } else {
      if (!receipt.notified || receipt.returnNotified || state.status.phase !== "ready") return
      receipt.returnNotified = true
    }
    try { this.ports.notify?.(threadId, transition, { ...state.preferred }) }
    catch { /* Notification delivery must never change the agent's execution. */ }
  }

  private finishOperation(threadId: string, state: State): void {
    if (state.receipt?.cancelled) {
      if (!state.status.recoveryRequired) state.status.phase = "stopped"
      return
    }
    if (state.status.phase === "switching") state.status.phase = state.stopped ? "stopped" : "ready"
    if (state.status.phase === "temporary" && this.ports.active(threadId) !== state.receipt?.fallbackTurnId) {
      state.status.phase = this.hasPending(threadId, state) ? "waiting" : "ready"
      if (state.receipt) state.receipt.phase = state.status.phase
    }
    this.notifyTransition(threadId, state, "returned")
  }

  continuation(threadId: string, turnId: string): string | undefined {
    const receipt = this.threads.get(threadId)?.receipt
    return receipt?.sourceTurnId === turnId && receipt.fallbackTurnId !== turnId ? receipt.fallbackTurnId : undefined
  }

  ownsAnswer(threadId: string, turnId: string): boolean {
    const receipt = this.threads.get(threadId)?.receipt
    return !receipt?.cancelled && (receipt?.fallbackTurnIds?.includes(turnId) ?? false)
  }

  async answer(threadId: string, askingTurn: string, text: string, commandId?: string): Promise<{ delivery: "started" | "busy"; turnId?: string } | undefined> {
    const state = this.threads.get(threadId)
    if (state && commandId && state.receipt?.answerCommandId === commandId) {
      if (state.receipt.answerTurnId) return { delivery: "started", turnId: state.receipt.answerTurnId }
      throw new Error("This answer's prior delivery is uncertain; it has not been resubmitted.")
    }
    if (state?.status.recoveryRequired) await this.retryRestore(threadId)
    if (!state || state.status.phase !== "waiting" || this.ports.active(threadId)) return
    if (!this.ownsAnswer(threadId, askingTurn)) return
    state.resumeWaiting = false
    state.status.phase = "switching"
    const epoch = state.epoch
    let acknowledged: string | undefined
    const operation = this.startTemporary(threadId, state, epoch, state.turnSequence, [{ type: "text", text, text_elements: [] }], commandId).then((id) => { acknowledged = id; return id }).catch((error: unknown) => {
      this.recoveryError(state, error)
      throw error
    }).finally(async () => {
      this.finishOperation(threadId, state)
      if (state.receipt) {
        try { await this.ports.persist(threadId, state.receipt) }
        catch (error) { this.recoveryError(state, error); if (!acknowledged) throw error }
      }
    })
    state.operation = operation.then(() => {}, () => {})
    try { const turnId = await operation; return turnId ? { delivery: "started", turnId } : { delivery: "busy" } }
    finally { state.operation = undefined }
  }

  isTemporary(threadId: string): boolean {
    const state = this.threads.get(threadId)
    return !!state && ["switching", "temporary", "waiting"].includes(state.status.phase)
  }

  observe({ method, params }: CodexNotification): void {
    if (!params || typeof params !== "object") return
    const p = params as Record<string, unknown>
    const id = typeof p.threadId === "string" ? p.threadId : ""
    const state = this.threads.get(id)
    if (!state) return
    const turn = p.turn as { id?: string; status?: string } | undefined
    if (method === "turn/started" && turn?.id) {
      state.turnSequence++
      if (state.expectedStart && state.receipt) {
        state.receipt.fallbackTurnId = turn.id
        state.receipt.fallbackTurnIds = [...new Set([...(state.receipt.fallbackTurnIds ?? []), turn.id])]
      }
      state.lastTurnId = turn.id
      state.prefixes.clear()
      return
    }
    if (method === "turn/completed" && turn?.id) {
      if (turn.status === "interrupted" || turn.status === "failed") this.cancel(id)
      state.lastTurnId = turn.id
      state.prefixes.clear()
      if (state.receipt?.fallbackTurnId === turn.id && !state.operation && !state.receipt.cancelled) {
        state.status.phase = this.hasPending(id, state) ? "waiting" : turn.status === "completed" ? "ready" : "stopped"
        state.receipt.phase = state.status.phase
        this.notifyTransition(id, state, "returned")
        void this.ports.persist(id, state.receipt).catch(() => {})
      } else if (!state.operation && state.receipt?.sourceTurnId !== turn.id && !state.stopped) {
        state.attempts = 0
      }
      return
    }
    if (!state.status.enabled || !state.ready || state.stopped || state.operation || state.status.recoveryRequired || this.isTemporary(id)) return
    if (method !== "item/agentMessage/delta" && method !== "item/completed") return
    const item = p.item as { id?: string; type?: string; text?: string } | undefined
    if (method === "item/completed" && item?.type !== "agentMessage") return
    const turnId = typeof p.turnId === "string" ? p.turnId : ""
    const itemId = typeof p.itemId === "string" ? p.itemId : item?.id
    if (!turnId || !itemId || (turnId !== this.ports.active(id) && turnId !== state.lastTurnId)) return
    const key = `${turnId}:${itemId}`
    if (state.prefixes.get(key) === null) return
    const text = (method === "item/completed" ? item?.text ?? "" : (state.prefixes.get(key) ?? "") + String(p.delta ?? "")).slice(0, 512)
    const result = text.length === 512 && !text.trim() ? "no" : refusalPrefix(text, method === "item/completed")
    state.prefixes.set(key, result === "pending" ? text : null)
    if (result === "match") void this.request(id, turnId, itemId)
  }

  request(threadId: string, turnId?: string, itemId = "manual"): Promise<void> {
    const state = this.threads.get(threadId)
    if (!state) return Promise.reject(new Error("Send a message from Cogpit first to activate model switching."))
    if (state.operation) return state.operation
    if (state.status.recoveryRequired) return Promise.reject(new Error("Restore the preferred model before starting another handoff."))
    if (state.preferred.model === HANDOFF_MODEL || this.isTemporary(threadId)) return Promise.resolve()
    const source = turnId ?? this.ports.active(threadId) ?? state.lastTurnId
    if (!source) return Promise.reject(new Error("No controlled turn is available to continue."))
    if (source !== this.ports.active(threadId) && source !== state.lastTurnId) return Promise.resolve()
    if (state.receipt?.sourceTurnId === source) return Promise.resolve()
    if (state.attempts >= 3) {
      state.stopped = true
      state.status.phase = "stopped"
      state.status.message = "Stopped after three consecutive handoffs. Send a message to continue."
      return Promise.resolve()
    }
    const epoch = state.epoch
    state.attempts++
    state.status.phase = "switching"
    state.status.message = undefined
    const modelChanges = handoffModelChanges(state.receipt)
    const lastHandoffAt = state.receipt?.lastHandoffAt
    const elapsed = Date.now() - Date.parse(lastHandoffAt ?? "")
    state.receipt = { sourceTurnId: source, sourceItemId: itemId, preferred: { ...state.preferred }, phase: "switching",
      lastHandoffAt,
      extendedPrompt: elapsed >= 0 && elapsed < HANDOFF_REPEAT_WINDOW_MS,
      ...(modelChanges ? { modelChanges } : {}) }
    const operation = this.perform(threadId, state, epoch, state.turnSequence).catch((error: unknown) => {
      if (state.epoch !== epoch && !state.holdingContinuation) return
      state.status.phase = "error"
      state.status.message = error instanceof Error ? error.message : String(error)
      state.status.recoveryRequired = true
      if (state.receipt) state.receipt.phase = "error"
    }).finally(async () => {
      this.finishOperation(threadId, state)
      if (state.receipt) await this.ports.persist(threadId, state.receipt).catch(() => {})
      state.operation = undefined
    })
    state.operation = operation
    return operation
  }

  private recordModel(state: State, turnId: string, model: string, at = new Date().toISOString()): void {
    if (!state.receipt) return
    const changes = handoffModelChanges(state.receipt) ?? []
    if (changes.at(-1)?.turnId === turnId && changes.at(-1)?.model === model) return
    state.receipt.modelChanges = [...changes, { turnId, model, at }]
  }

  private async steerTemporary(threadId: string, state: State, epoch: number, active: string, settings: HandoffSettings, input: Array<Record<string, unknown>>): Promise<boolean> {
    const receipt = state.receipt!
    const result = await this.ports.call<{ status: string }>("turn/settings/update", { threadId, turnId: active, ...settings })
    if (state.epoch !== epoch) {
      if (result.status === "applied") await this.ports.call("turn/settings/update", { threadId, turnId: active, ...state.preferred })
      return true
    }
    if (result.status === "targetUnavailable") return false
    if (result.status !== "applied") throw new Error(`Unexpected turn-settings result: ${result.status}`)
    this.recordModel(state, active, settings.model)
    receipt.fallbackTurnId = active
    receipt.fallbackTurnIds = [...new Set([...(receipt.fallbackTurnIds ?? []), active])]
    try { await this.ports.call("turn/steer", { threadId, expectedTurnId: active, input }) }
    catch (error) { await this.restoreActive(threadId); throw error }
    if (state.epoch !== epoch) {
      await this.ports.call("turn/settings/update", { threadId, turnId: active, ...state.preferred })
      return true
    }
    state.status.phase = "temporary"
    receipt.phase = "temporary"
    this.notifyTransition(threadId, state, "fallback")
    return true
  }

  private async perform(threadId: string, state: State, epoch: number, sequence: number): Promise<void> {
    const receipt = state.receipt!
    await this.ports.persist(threadId, receipt)
    const settings = await this.ports.fallbackSettings(state.preferred)
    if (state.epoch !== epoch) return
    if (state.turnSequence !== sequence) { state.status.phase = "ready"; state.status.message = "A newer turn ran; the earlier handoff was skipped."; return }
    const prompt = receipt.extendedPrompt ? EXTENDED_HANDOFF_PROMPT : HANDOFF_PROMPT
    const input = [{ type: "text", text: `<agent-message from="Cogpit automatic model handoff">${prompt}</agent-message>`, text_elements: [] }]
    const active = this.ports.active(threadId)
    if (active && active !== receipt.sourceTurnId) {
      state.status.phase = "ready"
      state.status.message = "A newer turn is running; the earlier handoff was skipped."
      return
    }
    if (active && await this.steerTemporary(threadId, state, epoch, active, settings, input)) return
    if (state.epoch !== epoch || this.ports.active(threadId)) return
    await this.startTemporary(threadId, state, epoch, sequence, input)
  }

  private async startTemporary(threadId: string, state: State, epoch: number, sequence: number, input: Array<Record<string, unknown>>, commandId?: string): Promise<string | undefined> {
    const receipt = state.receipt!
    const settings = await this.ports.fallbackSettings(state.preferred)
    if (state.epoch !== epoch || state.turnSequence !== sequence) return
    // Hold native automatic continuations until the primary defaults are restored.
    await this.ports.call("thread/increment_elicitation", { threadId })
    state.holdingContinuation = true
    receipt.holdingContinuation = true
    if (commandId) { receipt.answerCommandId = commandId; delete receipt.answerTurnId }
    let acknowledged: string | undefined
    let submitted = false
    let failed = false
    let failure: unknown
    try {
      await this.ports.persist(threadId, receipt)
      if (state.epoch === epoch && state.turnSequence === sequence) {
        const active = this.ports.active(threadId)
        if (active) {
          state.status.phase = "ready"
          state.status.message = "A newer turn is running; the earlier handoff was skipped."
        } else {
          state.expectedStart = true
          const startedAt = new Date().toISOString()
          let result: { turn: { id: string } }
          try {
            submitted = true
            result = await this.ports.call("turn/start", { threadId, input, ...settings, clientUserMessageId: commandId ?? `cogpit-handoff-${receipt.sourceTurnId}` })
          } finally { state.expectedStart = false }
          receipt.fallbackTurnId = result.turn.id
          this.recordModel(state, result.turn.id, settings.model, startedAt)
          acknowledged = result.turn.id
          if (commandId) receipt.answerTurnId = result.turn.id
          receipt.fallbackTurnIds = [...new Set([...(receipt.fallbackTurnIds ?? []), result.turn.id])]
          if (state.epoch !== epoch) {
            await this.ports.call("turn/interrupt", { threadId, turnId: result.turn.id })
            return acknowledged
          }
          state.status.phase = "temporary"
          receipt.phase = "temporary"
          this.notifyTransition(threadId, state, "fallback")
        }
      }
    } catch (error) { failed = true; failure = error }
    finally {
      if (!submitted && commandId) { delete receipt.answerCommandId; delete receipt.answerTurnId }
      try { await this.restore(threadId) }
      catch (error) {
        this.recoveryError(state, error)
        if (!acknowledged && !failed) { failed = true; failure = error }
      }
    }
    if (failed) throw failure
    return acknowledged
  }
}
