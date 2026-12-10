import type { ReactNode } from "react"
import { GoalSection } from "./goal"
import { ArrowRightLeft, LoaderCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConversationActions } from "./ConversationActions"
import { DelegatedSessions } from "./DelegatedSessions"
import { BoardLine } from "./board/BoardLine"
import { useSessionInventoryOptional } from "@/contexts/SessionInventoryContext"

interface ConversationComposerProps {
  sessionId: string | null
  isCompacting?: boolean
  readOnly: boolean
  onOpen: (dirName: string, fileName: string) => void
  handoffOpen: boolean
  handoffTarget?: string
  onHandoffOpenChange: (open: boolean) => void
  /** Whether the Crew panel is on screen, which makes the crew line redundant. */
  crewOpen?: boolean
  onOpenCrew?: () => void
  children: ReactNode
}

export function ConversationComposer({ sessionId, readOnly, isCompacting, onOpen, handoffOpen, handoffTarget, onHandoffOpenChange, crewOpen, onOpenCrew, children }: ConversationComposerProps) {
  // A crew shares its lead's board; a session in none shows its own.
  const crewRootId = useSessionInventoryOptional()?.sessions.find((session) => session.sessionId === sessionId)?.crew?.rootId
  return <div className="flex flex-col gap-1 rounded-t-xl bg-canvas/95 pt-1.5">
    {sessionId && !readOnly && <ConversationActions key={`actions:${sessionId}`} sessionId={sessionId} onOpen={onOpen} open={handoffOpen} initialTarget={handoffTarget} onOpenChange={onHandoffOpenChange} />}
    {sessionId && <DelegatedSessions key={`delegated:${sessionId}`} sessionId={sessionId} crewOpen={crewOpen} onOpenCrew={onOpenCrew} />}
    <div className="mx-3 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 empty:hidden">
      <BoardLine key={crewRootId ?? sessionId} boardSessionId={crewRootId ?? sessionId} />
      <GoalSection />
      {sessionId && !readOnly && <Button type="button" variant="ghost" size="xs" onClick={() => onHandoffOpenChange(true)}><ArrowRightLeft data-icon="inline-start" /> Transfer task</Button>}
      {isCompacting && <span role="status" className="inline-flex shrink-0 items-center gap-1.5 px-1 text-xs text-muted-foreground">
        <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin motion-reduce:animate-none" />Compacting context…
      </span>}
    </div>
    {children}
  </div>
}
