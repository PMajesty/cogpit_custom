import type { ReactNode } from "react"

const READER_BUBBLE = "ml-auto w-fit max-w-[min(85%,44rem)] rounded-2xl rounded-tr-md border border-border/60 bg-prompt-surface px-4 py-2.5 text-foreground"

/**
 * What the reader sent, drawn on the opposite theme so it is the first thing
 * to find when scrolling back. `messageKey` is how the sticky prompt banner
 * finds it again: "prompt" for the one that opened the turn, the block index
 * for one sent mid-turn.
 */
export function ReaderBubble({ messageKey, children }: { messageKey?: string; children: ReactNode }) {
  return (
    <div data-reader-prompt={messageKey} className={READER_BUBBLE}>
      {children}
    </div>
  )
}
