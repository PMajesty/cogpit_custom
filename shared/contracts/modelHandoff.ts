export interface ModelHandoffChange {
  turnId: string
  at: string
  model: string
}

export interface ModelHandoffStatus {
  enabled: boolean
  supported?: boolean
  phase: "pending" | "ready" | "switching" | "temporary" | "waiting" | "stopped" | "error"
  preferredModel?: string
  temporaryModel: string
  message?: string
  recoveryRequired?: boolean
  modelChanges?: ModelHandoffChange[]
}
