import { memo, useId } from "react"
import { Brain, ChevronRight } from "lucide-react"
import { cn } from "@/lib/utils"
import { useDisclosure, useDisclosureKey } from "./disclosure"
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

/** A note the provider actually shared, distinct from the observed tool calls around it. */
export function ReasoningSummary({ text, noteKey, forceOpen = false }: { text: string; noteKey?: string; forceOpen?: boolean }) {
  const [expanded, setExpanded] = useDisclosure(useDisclosureKey(noteKey ?? null), false)
  const open = forceOpen || expanded
  const textId = useId()
  return (
    <div className="my-1 min-w-0 rounded-r-md border-l-2 border-info/40 bg-info/5 px-3 py-1.5" data-scroll-anchor="">
      <button type="button" aria-expanded={open} aria-controls={textId} aria-disabled={forceOpen || undefined}
        onClick={() => { if (!forceOpen) setExpanded(!open) }}
        className="flex min-h-6 items-center gap-1.5 rounded-sm text-xs font-medium text-info hover:underline focus-visible:ring-2 focus-visible:ring-ring">
        <Brain className="size-3.5" aria-hidden="true" /> Model note
        <ChevronRight className={cn("size-3 motion-safe:transition-transform", open && "rotate-90")} aria-hidden="true" />
      </button>
      <p id={textId} className={cn("whitespace-pre-wrap wrap-anywhere text-xs leading-5 text-muted-foreground", open ? "max-h-96 overflow-y-auto" : "line-clamp-2")}>
        {text}
      </p>
    </div>
  )
}
