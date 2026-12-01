import { useCallback, useEffect, useRef } from "react"
import type { SessionView } from "../../shared/session/sessionDigest"

function persistedPrompts(turn: SessionView["turns"][number]) {
  return turn.contentBlocks.flatMap((block) => block.kind === "queued_prompt"
    ? [{ key: JSON.stringify([block.timestamp ?? "", block.content]), content: block.content }]
    : [])
}

interface UsePendingPromptsOpts {
  session: SessionView | null
  pendingMessages: string[]
  consumePending: (count?: number) => void
}

/**
 * Retires the optimistic previews of messages the reader sent once the
 * transcript shows them: a new turn per message, or the persisted copy of a
 * prompt queued mid-turn.
 */
export function usePendingPrompts({ session, pendingMessages, consumePending }: UsePendingPromptsOpts) {
  const prevTurnCountRef = useRef(0)
  const pendingCount = pendingMessages.length

  const resetTurnCount = useCallback((count: number) => {
    prevTurnCountRef.current = count
  }, [])

  const turns = session?.turns
  const lastTranscript = useRef<{ sessionId: string | null; turns: SessionView["turns"] | undefined } | null>(null)

  // Only compare transcript prompts while a send can have an optimistic echo.
  useEffect(() => {
    const sessionId = session?.sessionId ?? null
    const previous = lastTranscript.current
    lastTranscript.current = { sessionId, turns }
    if (!pendingCount || !turns || !previous || previous.sessionId !== sessionId || previous.turns === turns) return

    const olderTurns = new Set(previous.turns)
    const earlierPrompts = new Set((previous.turns ?? []).flatMap(persistedPrompts).map(prompt => prompt.key))
    let matched = 0
    for (const turn of turns) {
      if (olderTurns.has(turn)) continue
      for (const { key, content } of persistedPrompts(turn)) {
        if (earlierPrompts.has(key)) continue
        const pending = pendingMessages[matched]
        if (pending === content || (pending?.trim() === "" && content.length > 0)) matched++
      }
    }
    if (matched > 0) consumePending(matched)
  }, [session?.sessionId, turns, pendingMessages, pendingCount, consumePending])

  const turnCount = session?.turns.length ?? 0
  useEffect(() => {
    if (turnCount === 0) return
    const newTurns = turnCount - prevTurnCountRef.current
    if (newTurns > 0 && pendingCount > 0) consumePending(Math.min(newTurns, pendingCount))
    prevTurnCountRef.current = turnCount
  }, [turnCount, pendingCount, consumePending])

  return resetTurnCount
}
