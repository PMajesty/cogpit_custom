import { ChatStatusBadges } from "../ChatModeBadges"
import { memo } from "react"
import { GitBranch, Play, Bot, Users, ChevronRight, Archive } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { KillProcessButton } from "./LiveSessionsChrome"
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip"
import { PullRequestChips } from "@/components/PullRequestChips"
import { SessionContextMenu } from "@/components/SessionContextMenu"
import { cn } from "@/lib/utils"
import { formatRelativeTime } from "@/lib/format"
import { SessionPreview } from "./SessionPreview"
import { getStatusColor } from "./sessionStatusPresentation"
import { archivedReasonLabel, sessionTitle } from "./sessionListView"
import { useSessionRow, type SessionRowProps } from "./useSessionRow"
import { STATUS_DOT } from "./statusDot"
export type { SessionRowProps } from "./useSessionRow"

export const SessionRow = memo(function SessionRow(props: SessionRowProps) {
  const {
    session: s,
    isActiveSession,
    proc,
    killingPids,
    customName,
    worktreeName,
    teammateCount,
    teammatesCollapsed,
    onToggleTeammates,
    onSelectSession,
    onKill,
  } = props
  const {
    isLive, isNativeIdle, isDeferred, isTeammate, isArchived, statusLabel, dotState,
    menu, archiveAction, canKill, canResume, resuming, handleResume,
    justFinished, onHoverStart: handleHoverStart, onHoverEnd: handleHoverEnd,
  } = useSessionRow(props)
  const archivedLabel = archivedReasonLabel(s.archivedReason)
  const title = sessionTitle(s, customName)

  const sessionRow = (
    <div
      className={cn(
        "motion-list-item group relative flex min-h-9 w-full items-center gap-1.5 rounded-md px-2.5 py-2 transition-colors",
        cardStyle(isActiveSession, justFinished),
        isArchived && "opacity-60 hover:opacity-100 focus-within:opacity-100",
      )}
      data-archived={isArchived || undefined}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              data-live-session
              onClick={() => onSelectSession(s.dirName, s.fileName)}
              onMouseEnter={handleHoverStart}
              onMouseLeave={handleHoverEnd}
              onFocus={handleHoverStart}
              onBlur={handleHoverEnd}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          }
        >
          <span className="flex w-1.5 shrink-0 items-center justify-center" aria-hidden="true">
            {dotState && (
              <span data-status-dot={dotState} className={cn("size-1.5 rounded-full", STATUS_DOT[dotState])} />
            )}
          </span>
          <span className="flex-1 truncate text-sm leading-tight text-foreground">{title}</span>
          {!isArchived && <ChatStatusBadges sessionId={s.sessionId} />}
          {isTeammate && (
            <Badge variant="outline">
              <Bot data-icon="inline-start" />
              {title !== s.agentName ? s.agentName : "Agent"}
            </Badge>
          )}
          {isLive && !isDeferred && statusLabel && (
            <Badge
              variant="secondary"
              data-session-live-state
              className={cn(
                "shrink-0",
                isNativeIdle && "text-success",
                !isNativeIdle && getStatusColor(s.agentStatus, s.agentTerminalReason),
              )}
            >
              {statusLabel}
            </Badge>
          )}
          {isDeferred && (
            <Badge variant="outline" className="border-warning/30 bg-warning/10 text-warning">
              deferred
            </Badge>
          )}
          {worktreeName && (
            <Badge variant="outline">
              <GitBranch data-icon="inline-start" />
              {worktreeName}
            </Badge>
          )}
        </TooltipTrigger>
        <TooltipContent side="right" className="max-w-[280px]">
          <SessionPreview
            session={s}
            proc={proc}
            statusLabel={statusLabel}
            customName={customName}
            worktreeName={worktreeName}
          />
        </TooltipContent>
      </Tooltip>

      {!!teammateCount && onToggleTeammates && (
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onToggleTeammates(s.sessionId)}
          className="shrink-0"
          title={teammatesCollapsed ? "Show team agents" : "Hide team agents"}
          aria-label={teammatesCollapsed ? `Show ${teammateCount} team agents` : `Hide ${teammateCount} team agents`}
          aria-expanded={!teammatesCollapsed}
        >
          <Users data-icon="inline-start" />
          {teammateCount}
          <ChevronRight data-icon="inline-end" className={cn(
            "transition-transform duration-150",
            !teammatesCollapsed && "rotate-90"
          )} />
        </Button>
      )}

      {canResume && (
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={(event) => { event.stopPropagation(); handleResume() }}
          disabled={resuming}
          className="shrink-0 text-warning"
          title="Resume to evaluate deferred permission"
          aria-label="Resume to evaluate"
        >
          <Play data-icon="inline-start" />
          Resume
        </Button>
      )}

      {s.matchedPullRequestNumber ? (
        <Badge variant="outline" className="shrink-0 px-1">
          Matched #{s.matchedPullRequestNumber}
        </Badge>
      ) : (
        <PullRequestChips pullRequests={s.pullRequests} max={1} compact />
      )}
      {isArchived && (
        <Archive
          className="size-3 shrink-0 text-muted-foreground"
          aria-label={archivedLabel}
          role="img"
        />
      )}
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
        {formatRelativeTime(s.lastActivityAt || s.lastModified)}
      </span>

      {archiveAction && (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={(event) => { event.stopPropagation(); archiveAction.run() }}
          className="absolute right-0 top-0 bg-popover text-muted-foreground opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:text-foreground"
          title={archiveAction.label}
          aria-label={archiveAction.label}
        >
          <archiveAction.icon data-icon="inline-start" />
        </Button>
      )}

      {canKill && proc && onKill && (
        <KillProcessButton pid={proc.pid} disabled={killingPids.has(proc.pid)} onKill={onKill} />
      )}
    </div>
  )

  return menu ? <SessionContextMenu {...menu}>{sessionRow}</SessionContextMenu> : sessionRow
})

// -- Helpers --

function cardStyle(isActive: boolean, isNewlyCompleted: boolean): string {
  if (isActive) return "bg-accent"
  if (isNewlyCompleted) return "bg-success/10"
  return "hover:bg-accent/60"
}
