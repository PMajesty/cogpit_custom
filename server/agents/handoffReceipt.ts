import type { ModelHandoffStatus, ModelHandoffChange } from "../../shared/contracts/modelHandoff"

export const HANDOFF_MODEL = "gpt-6.1-sol"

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
