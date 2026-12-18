/** Only masked keys and the selected connection's read-only usage may leave the host. */
export interface QCodePlan {
  id: string
  name: string
  expiresAt?: string
  today?: number
  dailyLimit?: number
  month?: number
  monthlyLimit?: number
  opusWeek?: number
  opusLimit?: number
  balance?: number
  expired?: boolean
  unavailable?: boolean
}

export interface QCodeStatus {
  activeId: string
  keys: { id: string; label: string }[]
  linked: boolean
  quota?: { plans: QCodePlan[]; fetchedAt: number }
  planId?: string
  quotaError?: string
}

export type QCodeChange =
  | { action: "add"; key: string; label: string }
  | { action: "select" | "forget" | "plan"; id: string }
  | { action: "token"; token: string }
  | { action: "unlink" }
