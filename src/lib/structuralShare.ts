import { jsonEqual } from "./jsonEqual"

/**
 * A freshly fetched list that keeps the previous object for every unchanged
 * item, and is the previous array itself when nothing changed, so memoized
 * consumers skip the items (or the whole list) that did not move.
 */
export function shareList<T>(previous: readonly T[], next: readonly T[], keyOf: (item: T) => string): T[] {
  const previousByKey = new Map(previous.map((item) => [keyOf(item), item]))
  let unchanged = previous.length === next.length
  const shared = next.map((item, index) => {
    const old = previousByKey.get(keyOf(item))
    const kept = old !== undefined && jsonEqual(old, item) ? old : item
    if (kept !== previous[index]) unchanged = false
    return kept
  })
  return unchanged ? previous as T[] : shared
}
