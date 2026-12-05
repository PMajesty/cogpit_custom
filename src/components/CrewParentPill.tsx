import { useMemo } from "react"
import { CornerLeftUp } from "lucide-react"
import { Button } from "@/components/ui/button"
import { crewSessionTitle } from "@/components/LiveSessions/crew"
import { useSessionInventoryOptional } from "@/contexts/SessionInventoryContext"
import { useSessionNames } from "@/hooks/useSessionNames"
import { revealSessionById, revealSessionPath, sessionPath } from "@/lib/revealSession"

/**
 * For a session another session started through Cogpit: who it reports to,
 * beside its own pill, opening that session on click. Renders nothing for a
 * session nothing started.
 */
export function CrewParentPill({ sessionId }: { sessionId: string }) {
  const inventory = useSessionInventoryOptional()
  const { names } = useSessionNames()
  const knownById = useMemo(
    () => new Map((inventory?.sessions ?? []).map((session) => [session.sessionId, session])),
    [inventory?.sessions],
  )
  const crew = knownById.get(sessionId)?.crew
  if (!crew) return null

  const parent = knownById.get(crew.parentId)
  const title = crewSessionTitle(crew.parentId, knownById, names) ?? crew.parentTitle ?? "the session that started it"
  const open = () => {
    if (parent) revealSessionPath(sessionPath(parent.dirName, parent.fileName))
    else void revealSessionById(crew.parentId)
  }

  return (
    <div title={`Reports to ${title}`} className="relative flex h-8 min-w-8 max-w-56 shrink-[4] items-center gap-1 text-xs">
      <Button type="button" variant="ghost" size="icon-xs" data-crew-parent onClick={open}
        aria-label={`Reports to ${title}`} title={`Open ${title}, which started this session`}
        className="caption-action shrink-0 text-muted-foreground">
        <CornerLeftUp className="size-3.5" aria-hidden="true" />
      </Button>
      <span className="truncate font-medium text-muted-foreground">{title}</span>
    </div>
  )
}
