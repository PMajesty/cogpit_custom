export const GOAL_OBJECTIVE_LIMIT = 4_000

/** The native goal API counts Unicode code points in the trimmed objective. */
export function goalObjectiveLength(value: string): number {
  let length = 0
  for (const _point of value.trim()) length++
  return length
}
