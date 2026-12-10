import { memo } from "react"
import type { ThinkingBlock as ThinkingBlockType } from "../../../shared/session/types"

interface ThinkingBlockProps {
  blocks: ThinkingBlockType[]
}

export const ThinkingBlock = memo(function ThinkingBlock({ blocks }: ThinkingBlockProps) {
  if (blocks.length === 0) return null

  return (
    <div data-scroll-anchor="" className="flex flex-col gap-2">
      {blocks.map((block, i) => (
        <p
          key={i}
          className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words text-xs italic leading-5 text-muted-foreground"
        >
          {block.thinking}
        </p>
      ))}
    </div>
  )
})

/** Explicit model summaries are never folded into the tool-activity transcript. */
export function ReasoningSummary({ children, forceOpen = false }: { children: React.ReactNode; forceOpen?: boolean }) {
  return (
    <details open={forceOpen || undefined} className="min-w-0 rounded-md px-2 text-muted-foreground" data-scroll-anchor="">
      <summary className="cursor-pointer rounded-md py-1.5 text-xs font-medium hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">Reasoning summary</summary>
      <div className="ml-1 max-h-96 overflow-y-auto border-l px-3 py-1 whitespace-pre-wrap wrap-anywhere text-xs leading-5">{children}</div>
    </details>
  )
}
