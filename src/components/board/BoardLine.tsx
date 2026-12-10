import { ChevronDown, ListChecks } from "lucide-react"
import { useSessionBoards } from "@/hooks/useSessionBoards"
import { useSessionNamer } from "@/hooks/useSessionNamer"
import { formatRelativeTime } from "@/lib/format"
import { cn } from "@/lib/utils"
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover"
import { BoardItemText } from "./BoardItemText"
import { filledSections, needsYouCount, needsYouLabel, TONE_TEXT } from "./boardView"

export function BoardLine({ boardSessionId }: { boardSessionId: string | null }) {
  const boards = useSessionBoards()
  const nameOf = useSessionNamer()
  const board = boardSessionId ? boards.get(boardSessionId) : undefined
  if (!board) return null

  const sections = filledSections(board)
  const waiting = needsYouCount(board)
  const keeper = nameOf(board.sessionId)
  const updated = formatRelativeTime(new Date(board.updatedAt).toISOString())
  const when = updated === "now" ? "just now" : /^\d+[mhd]$/.test(updated) ? `${updated} ago` : `on ${updated}`
  return <Popover>
    <PopoverTrigger title="Open agent status summary" className="inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
      <ListChecks className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="max-w-52 truncate">{board.title || "Agent summary"}</span>
      {waiting > 0 && <span className="shrink-0 text-warning">{needsYouLabel(waiting)}</span>}
      <ChevronDown className="size-3 shrink-0" aria-hidden="true" />
    </PopoverTrigger>
    <PopoverContent side="top" aria-label="Agent status summary" className="w-96 max-w-[calc(100vw-1rem)] overflow-y-auto p-3 text-sm">
      <div className="font-medium wrap-anywhere">{board.title || "Agent summary"}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{keeper && `${keeper} · `}Updated {when}{board.progress && ` · ${board.progress.done}/${board.progress.total} done`}</div>
      {sections.map((section, index) => <section key={index} aria-label={section.title} className="mt-3">
        <h3 className={cn("text-xs font-medium text-muted-foreground", section.tone && TONE_TEXT[section.tone])}>{section.title}</h3>
        <ul className="mt-1 list-disc space-y-1 pl-4 marker:text-muted-foreground">{section.items.map((item, i) =>
          <li key={i} className="wrap-anywhere"><BoardItemText text={item} /></li>)}</ul>
      </section>)}
    </PopoverContent>
  </Popover>
}
