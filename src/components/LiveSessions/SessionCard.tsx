import { ChatStatusBadges } from "../ChatModeBadges"
import { memo, useState, type MouseEventHandler, type ReactNode } from "react"
import {
  Archive,
  ArchiveRestore,
  Pin,
  PinOff,
  CornerLeftUp,
  Bot,
  ChevronRight,
  Folder,
  GitBranch,
  Play,
  Users,
  X,
} from "lucide-react"
import { SessionStatusLine, useStatusLinkBoard } from "@/components/board/StatusLink"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import { ProjectFavicon } from "@/components/ProjectFavicon"
import { PullRequestChips } from "@/components/PullRequestChips"
import { SessionContextMenu } from "@/components/SessionContextMenu"
import { SessionBadges } from "@/components/shared/SessionBadges"
import { Tooltip } from "@base-ui/react/tooltip"
import { cn } from "@/lib/utils"
import { formatRelativeTime } from "@/lib/format"
import { getStatusColor } from "./sessionStatusPresentation"
import { archivedReasonLabel, isUntitledSession, sessionHeadline } from "./sessionListView"
import { describeSessionRow } from "./sessionRowState"
import { SessionPreview } from "./SessionPreview"
import type { SessionRowProps } from "./SessionRow"
import { STATUS_DOT } from "./statusDot"
import { useHoverPrefetch } from "./useHoverPrefetch"
import { CrewFold } from "./CrewFold"
import type { CrewCounts, MemberStatus } from "./crew"
import type { ActiveSessionInfo } from "./types"
import { getSessionRecencyMs } from "../../../shared/session-ordering"
import { isRecentlyActive } from "@/lib/sessionActivity"

const EMPTY_NAMES: Record<string, string> = {}

export type SessionCardHint = { side: "right" | "bottom"; content: ReactNode }

type SessionCardProps = SessionRowProps & {
  tooltip: Tooltip.Handle<SessionCardHint>
  pinned?: boolean
  onTogglePin?: (session: ActiveSessionInfo) => void
  waitingForInput?: boolean
  compact?: boolean
  projectLabel?: string
  /** Where the project's icon comes from; the card falls back to a folder. */
  projectPath?: string
  /**
   * Print the project under the title. On when the list mixes projects, so
   * every card says where it belongs; off when the list is one project, where
   * the preview still names it.
   */
  showProject?: boolean
  /** The crew riding with this session: the card closes with its line, and its dot and time are the crew's. */
  crew?: CardCrew
  /** For a crew member listed on its own: who started it, in place of the project. */
  lineage?: CardLineage
  sessionNames?: Record<string, string>
  activeSessionKey?: string | null
}

export interface CardCrew {
  members: ActiveSessionInfo[]
  counts: CrewCounts
  statusOf: (member: ActiveSessionInfo) => MemberStatus
  /** When the session or any member last did something. */
  activityAt: string
  open: boolean
  onToggle: () => void
}

export interface CardLineage {
  parentTitle: string
  /** The crew's root, when it is not the parent. */
  rootTitle?: string
  onOpenParent: () => void
}

/**
 * A session in the sidebar's list: its title, then one quiet line saying
 * where it lives and what it is doing. The prompts, branch and vitals wait in
 * the hover preview; pull requests and a crew add a line only when there are
 * any.
 */
export const SessionCard = memo(function SessionCard({
  session: s,
  tooltip,
  projectLabel,
  projectPath,
  showProject,
  isActiveSession,
  proc,
  killingPids,
  isNewlyCompleted,
  customName,
  worktreeName,
  teammateCount,
  teammatesCollapsed,
  onToggleTeammates,
  onSelectSession,
  onKill,
  onDuplicateSession,
  onDeleteSession,
  onArchiveSession,
  onUnarchiveSession,
  onRenameSession,
  onPrefetchSession,
  onResumeSession,
  crew,
  lineage,
  sessionNames = EMPTY_NAMES,
  activeSessionKey = null,
  waitingForInput = false,
  compact = false,
  pinned,
  onTogglePin,
}: SessionCardProps) {
  const {
    isLive,
    isRunning,
    isNativeIdle,
    isDeferred,
    isReadOnly,
    isTeammate,
    isArchived,
    statusLabel,
    dotState,
  } = describeSessionRow(s, proc, isNewlyCompleted)
  const [resuming, setResuming] = useState(false)
  const headline = sessionHeadline(s, customName)
  const untitled = isUntitledSession(s, customName)
  const projectEyebrow = showProject && !lineage ? projectLabel : undefined
  const shownDot = crewDot(crew?.counts, dotState)
  const crewIsAhead = crew !== undefined
    && Date.parse(crew.activityAt) > getSessionRecencyMs(s)
  const archivedLabel = archivedReasonLabel(s.archivedReason)
  const archiveAction = isArchived
    ? onUnarchiveSession && { label: "Restore from archive", icon: ArchiveRestore, run: () => onUnarchiveSession(s) }
    : onArchiveSession && (!isRunning || s.switchedAccount) && { label: "Archive session", icon: Archive, run: () => onArchiveSession(s) }
  const PinIcon = pinned ? PinOff : Pin
  const pinLabel = pinned ? "Unpin chat" : "Pin chat"
  const canPin = Boolean(onTogglePin) && !isArchived
  const canKill = Boolean(proc && onKill) && isRunning && !isReadOnly && !isArchived
  const hasActions = canPin || archiveAction || canKill
  const canResume = isDeferred && Boolean(onResumeSession) && !isReadOnly
  const hasTeamToggle = Boolean(teammateCount) && Boolean(onToggleTeammates)
  const hasPullRequests = Boolean(s.matchedPullRequestNumber) || Boolean(s.pullRequests?.length)
  const hasFooter = canResume || hasTeamToggle || hasPullRequests
  const isCompact = compact
  const waiting = waitingForInput || s.waitingForInput || isDeferred
  const inputLabel = s.waitingForInput ? "Input requested" : "Waiting for input"
  const working = isRunning && !waiting

  const statusBoard = useStatusLinkBoard(s.sessionId)
  // The hover actions take the bottom corner unless a crew or a status line ends the card there.
  const corner = isCompact || statusBoard || hasFooter || crew ? "top-1" : "bottom-1.5"

  const { onHoverStart, onHoverEnd } = useHoverPrefetch(
    onPrefetchSession && !isActiveSession
      ? () => onPrefetchSession(s.dirName, s.fileName)
      : undefined,
  )

  const handleResume = () => {
    if (!onResumeSession || resuming) return
    setResuming(true)
    onResumeSession(s.sessionId, s.cwd, s.dirName)
    setTimeout(() => setResuming(false), 3000)
  }

  const card = (
    <div
      data-session-card
      data-archived={isArchived || undefined}
      className={cn(
        "group relative flex flex-col rounded-lg transition-colors",
        !compact && "motion-list-item list-row-lazy",
        isCompact && !lineage && !crew && !hasFooter && !statusBoard && "list-row-lazy [--list-row-size:2rem]",
        isActiveSession ? "bg-accent md:shadow-[inset_2px_0_var(--info)]" : "hover:bg-accent/60",
        isArchived && "opacity-60 hover:opacity-100 focus-within:opacity-100",
        lineage && "ml-2 border-l border-sidebar-foreground/15",
      )}
    >
      {lineage && (
        <button
          type="button"
          data-crew-lineage
          onClick={lineage.onOpenParent}
          aria-label={`Open ${lineage.parentTitle}, which started this session`}
          className="flex min-w-0 items-center gap-1.5 rounded-t-lg px-2.5 pl-6 pt-2 text-left text-[11px] leading-tight outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <CornerLeftUp className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="sr-only">Reports to</span>
          <span className="truncate font-medium text-foreground/90">{lineage.parentTitle}</span>
          {lineage.rootTitle && (
            <span className="truncate text-muted-foreground">· {lineage.rootTitle}</span>
          )}
        </button>
      )}
      <Tooltip.Trigger
        data-slot="tooltip-trigger"
        handle={tooltip}
        delay={450}
        payload={{ side: "right", content: (
          <SessionPreview
            session={s}
            proc={proc}
            statusLabel={statusLabel}
            customName={customName}
            worktreeName={worktreeName}
            projectLabel={projectEyebrow ? undefined : projectLabel}
          />
        ) }}
        render={
          <button
            type="button"
            data-live-session
            data-session-search-item
            onClick={() => onSelectSession(s.dirName, s.fileName)}
            onMouseEnter={onHoverStart}
            onMouseLeave={onHoverEnd}
            onFocus={onHoverStart}
            onBlur={onHoverEnd}
            aria-current={isActiveSession ? "true" : undefined}
            className={cn(
              "flex w-full flex-col rounded-lg px-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
              isCompact ? "min-h-8 justify-center px-2 py-1.5" : "gap-1",
              !isCompact && (lineage ? "pt-1" : "pt-2"),
              !isCompact && (hasFooter || crew ? "pb-1.5" : "pb-2"),
            )}
          />
        }
      >
        <span className={cn("flex items-start gap-2", isCompact && "items-center")}>
          {!isCompact && <span className="mt-[7px] flex w-1.5 shrink-0 justify-center" aria-hidden="true">
            {shownDot && (
              <span
                data-status-dot={shownDot}
                className={cn("size-1.5 rounded-full", STATUS_DOT[shownDot])}
              />
            )}
          </span>}
          {!isArchived && <ChatStatusBadges sessionId={s.sessionId} />}
          <span
            className={cn(
              "min-w-0 flex-1 text-sm leading-snug",
              isCompact ? "line-clamp-2 wrap-anywhere" : "truncate",
              isCompact && hasActions && !waiting && !working && "pr-14",
              untitled ? "text-muted-foreground" : "font-medium text-foreground",
            )}
          >
            {headline}
          </span>
          {(!isCompact || canResume) && (
            <span
              data-crew-activity={crewIsAhead || undefined}
              className={cn("ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground",
                crewIsAhead && isRecentlyActive({ ...s, lastActivityAt: crew.activityAt }) && "text-success")}
            >
              {crewIsAhead ? `crew active ${formatRelativeTime(crew.activityAt)}` : formatRelativeTime(s.lastActivityAt || s.lastModified)}
            </span>
          )}
          {isCompact && !waiting && !working && <span className="sr-only" aria-label="Idle">Idle</span>}
          {isCompact && (waiting || working) && (
            <span className={cn("flex shrink-0 justify-end", canPin && (archiveAction || canKill) && "min-w-[50px]")}>
              <span
                aria-label={waiting ? inputLabel : "Working"}
                className={cn(
                  "inline-flex items-center gap-1 whitespace-nowrap text-[11px]",
                  hasActions && "group-hover:opacity-0 group-has-[[data-row-action]:focus-visible]:opacity-0",
                  waiting ? "text-warning" : "text-success",
                )}
              >
                <span className={cn("size-1.5 rounded-full", waiting ? "bg-warning" : "bg-success")} />
                {s.waitingForInput ? inputLabel : waiting ? "Waiting" : "Working"}
              </span>
            </span>
          )}
        </span>
        {!isCompact && <span className="flex flex-wrap items-center empty:hidden gap-x-2 gap-y-1 pl-3.5 text-[11px] text-muted-foreground">
          {projectEyebrow && (
            <span data-session-project className="flex min-w-0 items-center gap-1">
              <ProjectFavicon
                projectPath={projectPath}
                fallback={<Folder className="size-3 shrink-0" aria-hidden="true" />}
                className="size-3"
              />
              <span className="truncate">{projectEyebrow}</span>
            </span>
          )}
          {(s.waitingForInput || (isLive && !isDeferred && statusLabel)) && (
            <span
              data-session-live-state
              className={cn("truncate", s.waitingForInput ? "text-warning" : isNativeIdle ? "text-success" : getStatusColor(s.agentStatus, s.agentTerminalReason))}
            >
              {s.waitingForInput ? inputLabel : statusLabel}
            </span>
          )}
          {isDeferred && !canResume && (
            <Badge variant="outline" className="border-warning/30 bg-warning/10 text-warning">
              deferred
            </Badge>
          )}
          {isTeammate && (
            <Badge variant="outline">
              <Bot data-icon="inline-start" />
              {headline !== s.agentName ? s.agentName : "Agent"}
            </Badge>
          )}
          <SessionBadges access={s.access} />
          {worktreeName && (
            <Badge variant="outline">
              <GitBranch data-icon="inline-start" />
              {worktreeName}
            </Badge>
          )}
          {isArchived && (
            <span className="flex items-center gap-1">
              <Archive className="size-3 shrink-0" aria-label={archivedLabel} role="img" />
              Archived
            </span>
          )}
        </span>}
      </Tooltip.Trigger>

      {(statusBoard || hasFooter || crew) && (
        <div className="flex flex-wrap items-center gap-x-2 px-2.5 pb-1 pl-6">
          {statusBoard && <SessionStatusLine board={statusBoard} />}
          {isCompact && statusBoard && !hasFooter && !crew && (waiting || working) && (
            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
              {formatRelativeTime(s.lastActivityAt || s.lastModified)}
            </span>
          )}

          {hasFooter && (
            <div className="flex max-w-full flex-wrap items-center gap-1">
              {s.matchedPullRequestNumber ? (
                <Badge variant="outline" className="px-1">
                  Matched #{s.matchedPullRequestNumber}
                </Badge>
              ) : (
                <PullRequestChips pullRequests={s.pullRequests} max={2} compact />
              )}
              {hasTeamToggle && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => onToggleTeammates?.(s.sessionId)}
                  aria-expanded={!teammatesCollapsed}
                  aria-label={teammatesCollapsed ? `Show ${teammateCount} team agents` : `Hide ${teammateCount} team agents`}
                >
                  <Users data-icon="inline-start" />
                  {teammateCount}
                  <ChevronRight
                    data-icon="inline-end"
                    className={cn("transition-transform duration-150", !teammatesCollapsed && "rotate-90")}
                  />
                </Button>
              )}
              {canResume && (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={handleResume}
                  disabled={resuming}
                  className="text-warning"
                  title="Resume to evaluate deferred permission"
                  aria-label="Resume to evaluate"
                >
                  <Play data-icon="inline-start" />
                  Resume
                </Button>
              )}
            </div>
          )}

          {crew && (
            <CrewFold
              host={s}
              members={crew.members}
              counts={crew.counts}
              statusOf={crew.statusOf}
              open={crew.open}
              onToggle={crew.onToggle}
              sessionNames={sessionNames}
              activeSessionKey={activeSessionKey}
              onSelectSession={onSelectSession}
            />
          )}
        </div>
      )}

      {hasActions && (
        <div className={cn(
          "pointer-events-none absolute right-2 flex items-center gap-0.5 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100",
          corner,
          !isCompact && "rounded-md bg-popover",
        )}>
          {canPin && <RowAction tooltip={tooltip} label={pinLabel} icon={PinIcon} onClick={() => onTogglePin?.(s)} />}
          {archiveAction && <RowAction tooltip={tooltip} label={archiveAction.label} icon={archiveAction.icon} onClick={archiveAction.run} />}
          {canKill && proc && onKill && (
            <RowAction
              tooltip={tooltip}
              label={`Kill process ${proc.pid}`}
              icon={X}
              disabled={killingPids.has(proc.pid)}
              onClick={(event) => onKill(proc.pid, event)}
              destructive
            />
          )}
        </div>
      )}
    </div>
  )

  if (canPin || onDuplicateSession || onDeleteSession || onRenameSession || onArchiveSession || onUnarchiveSession) {
    return (
      <SessionContextMenu
        onTogglePin={canPin ? () => onTogglePin?.(s) : undefined}
        pinned={pinned}
        sessionLabel={s.slug || s.firstUserMessage?.slice(0, 30) || s.sessionId.slice(0, 12)}
        customName={customName}
        onDuplicate={onDuplicateSession ? () => onDuplicateSession(s.dirName, s.fileName) : undefined}
        onDelete={onDeleteSession ? () => onDeleteSession(s) : undefined}
        onRename={onRenameSession ? (name) => onRenameSession(s.sessionId, name) : undefined}
        onArchive={onArchiveSession && !isArchived ? () => onArchiveSession(s) : undefined}
        onUnarchive={onUnarchiveSession && isArchived ? () => onUnarchiveSession(s) : undefined}
        archiveDisabled={isRunning && !s.switchedAccount}
      >
        {card}
      </SessionContextMenu>
    )
  }

  return card
})

function RowAction({ tooltip, label, icon: Icon, onClick, disabled, destructive }: {
  tooltip: Tooltip.Handle<SessionCardHint>
  label: string
  icon: typeof Pin
  onClick: MouseEventHandler<HTMLButtonElement>
  disabled?: boolean
  destructive?: boolean
}) {
  return (
    <Tooltip.Trigger
      handle={tooltip}
      delay={0}
      payload={{ side: "bottom", content: label }}
      data-slot="button"
      data-row-action=""
      type="button"
      aria-label={label}
      render={<button disabled={disabled} />}
      onClick={onClick}
      className={cn(buttonVariants({ variant: "ghost", size: "icon-xs" }), "size-6", destructive ? "text-destructive" : "text-muted-foreground hover:text-foreground")}
    >
      <Icon className="size-3.5" />
    </Tooltip.Trigger>
  )
}

/** A crew's root wears the crew's state: someone waiting outranks someone working. */
function crewDot(
  counts: CrewCounts | undefined,
  own: keyof typeof STATUS_DOT | null,
): keyof typeof STATUS_DOT | null {
  if (!counts) return own
  if (counts.needsYou > 0 || own === "attention") return "attention"
  if (counts.working > 0) return "working"
  return own
}
