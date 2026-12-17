import { useState } from "react"
import { Archive, ArchiveRestore } from "lucide-react"
import { describeSessionRow } from "./sessionRowState"
import { useHoverPrefetch } from "./useHoverPrefetch"
import type { ActiveSessionInfo, RunningProcess } from "./types"

export interface SessionActions {
  onSelectSession: (dirName: string, fileName: string) => void
  onKill?: (pid: number, event: React.MouseEvent) => void
  onDuplicateSession?: (dirName: string, fileName: string) => void
  onDeleteSession?: (session: ActiveSessionInfo) => void
  onArchiveSession?: (session: ActiveSessionInfo) => void
  onUnarchiveSession?: (session: ActiveSessionInfo) => void
  onRenameSession?: (sessionId: string, name: string) => void
  onPrefetchSession?: (dirName: string, fileName: string) => void
  onResumeSession?: (sessionId: string, cwd: string | undefined, dirName: string) => void
}

export interface SessionRowProps extends SessionActions {
  session: ActiveSessionInfo
  isActiveSession: boolean
  proc: RunningProcess | undefined
  killingPids: Set<number>
  isNewlyCompleted?: boolean
  customName?: string
  /** When set, this session belongs to a git worktree — shows an indicator badge. */
  worktreeName?: string
  /** Number of teammate sessions nested under this lead — shows a collapse chip. */
  teammateCount?: number
  /** Whether the nested teammate group is currently collapsed. */
  teammatesCollapsed?: boolean
  /** Toggles the nested teammate group of the session with this id open/closed. */
  onToggleTeammates?: (sessionId: string) => void
}

/** Cards and nested rows share actions, but render them in different places. */
export function useSessionRow({
  session, proc, isNewlyCompleted, customName, isActiveSession, onPrefetchSession, onResumeSession,
  onArchiveSession, onUnarchiveSession, onRenameSession, onDeleteSession, onDuplicateSession, onKill,
  pinned, onTogglePin,
}: SessionRowProps & { pinned?: boolean; onTogglePin?: (session: ActiveSessionInfo) => void }) {
  const state = describeSessionRow(session, proc, isNewlyCompleted)
  const { isArchived, isRunning, isReadOnly, isDeferred } = state
  const hover = useHoverPrefetch(onPrefetchSession && !isActiveSession
    ? () => onPrefetchSession(session.dirName, session.fileName)
    : undefined)
  const [resuming, setResuming] = useState(false)
  const canResume = isDeferred && !!onResumeSession && !isReadOnly
  function handleResume() {
    if (!canResume || resuming) return
    setResuming(true)
    onResumeSession(session.sessionId, session.cwd, session.dirName)
    // Let the user retry if the parent keeps this row mounted.
    setTimeout(() => setResuming(false), 3000)
  }

  const togglePin = onTogglePin && !isArchived ? () => onTogglePin(session) : undefined
  const archiveDisabled = isRunning && !session.switchedAccount
  const onArchive = onArchiveSession && !isArchived ? () => onArchiveSession(session) : undefined
  const onUnarchive = onUnarchiveSession && isArchived ? () => onUnarchiveSession(session) : undefined
  const archiveAction = onUnarchive
    ? { label: "Restore from archive", icon: ArchiveRestore, run: onUnarchive }
    : onArchive && !archiveDisabled && { label: "Archive session", icon: Archive, run: onArchive }
  const hasMenu = togglePin || onDuplicateSession || onDeleteSession || onRenameSession || onArchiveSession || onUnarchiveSession
  const menu = hasMenu ? {
    sessionLabel: session.slug || session.firstUserMessage?.slice(0, 30) || session.sessionId.slice(0, 12),
    customName, pinned, onTogglePin: togglePin, archiveDisabled, onArchive, onUnarchive,
    onDuplicate: onDuplicateSession && (() => onDuplicateSession(session.dirName, session.fileName)),
    onDelete: onDeleteSession && (() => onDeleteSession(session)),
    onRename: onRenameSession && ((name: string) => onRenameSession(session.sessionId, name)),
  } : null
  const canKill = !!(proc && onKill) && isRunning && !isReadOnly && !isArchived
  return { ...state, ...hover, menu, archiveAction, togglePin, canKill, canResume, resuming, handleResume }
}
