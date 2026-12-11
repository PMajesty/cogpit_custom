import { useEffect, useReducer } from "react"
import type { PendingInteraction } from "../../shared/session/interactiveState"

export function useQuestionExpired(deadline?: number): boolean {
  const [, refresh] = useReducer(value => value + 1, 0)
  useEffect(() => {
    if (deadline === undefined) return
    const timer = window.setTimeout(refresh, Math.max(0, deadline - Date.now()))
    return () => window.clearTimeout(timer)
  }, [deadline])
  return deadline !== undefined && deadline <= Date.now()
}

export function useUnexpiredInteraction(interaction: PendingInteraction): PendingInteraction {
  const expired = useQuestionExpired(interaction?.type === "question" ? interaction.expiresAt : undefined)
  return expired ? null : interaction
}
