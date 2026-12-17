import { instanceDirName, splitInstanceDirName } from "../../shared/session/instances"
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch } from "react"
import { useNewSession } from "@/hooks/useNewSession"
import { loadProjects } from "@/lib/projectsStore"
import { usePreferredAccount, useReadProjectConnection } from "@/lib/agents/preferredAccount"
import type { SessionView } from "../../shared/session/sessionDigest"
import type { PermissionsConfig } from "@/lib/permissions"
import type { SessionAction } from "@/hooks/useSessionState"
import type { SessionController } from "@/lib/sessionLoader"
import {
  DISCOVERED_DIRNAME_KIND,
  agentKindForDirName,
  descriptorFor,
  findProjectDirNameForCwd,
  projectDirNameFor,
  type AgentKind,
} from "@/lib/agents"

interface UseProjectSessionLaunchOptions {
  permissionsConfig: PermissionsConfig
  beginPermissionDraft?: (kind: AgentKind) => void
  dispatch: Dispatch<SessionAction>
  sessions: SessionController
  isMobile: boolean
  defaultAgentKind: AgentKind
  pendingDirName: string | null
  pendingCwd: string | null
  model: string
  effort: string
  contextWindowTokens?: number | null
  fastMode: boolean
  serviceTier?: string
  subagentTier?: string
  ultracode: boolean
  mcpConfig: string | null
  onModelRejected: (rejectedModel: string) => void
}

/**
 * Owns lazy new-session launch state and agent-aware project resolution.
 *
 * One agent's dirName is a lossy encoding of the cwd that can only be looked
 * up, never recomputed, so a pending session remembers that agent's matching
 * directory — whichever agent it starts in — and the composer can switch
 * agents without losing the real cwd.
 */
export function useProjectSessionLaunch({
  permissionsConfig,
  beginPermissionDraft,
  dispatch,
  sessions,
  isMobile,
  defaultAgentKind,
  pendingDirName,
  pendingCwd,
  model,
  effort,
  contextWindowTokens,
  fastMode,
  serviceTier,
  subagentTier,
  ultracode,
  mcpConfig,
  onModelRejected,
}: UseProjectSessionLaunchOptions) {
  const sessionFinalizedRef = useRef<((parsed: SessionView) => void) | null>(null)
  const liveSessionsRefreshRef = useRef<(() => void) | null>(null)
  const [pendingFirstMessage, setPendingFirstMessage] = useState<string | null>(null)

  const newSession = useNewSession({
    permissionsConfig,
    dispatch,
    sessions,
    isMobile,
    onSessionFinalized: (parsed) => {
      sessionFinalizedRef.current?.(parsed)
      // Refresh once optimistically and again after active-session indexing.
      setTimeout(() => liveSessionsRefreshRef.current?.(), 300)
      setTimeout(() => liveSessionsRefreshRef.current?.(), 2000)
    },
    onCreateStarted: setPendingFirstMessage,
    onModelRejected,
    model,
    effort,
    contextWindowTokens,
    fastMode,
    serviceTier,
    subagentTier,
    ultracode,
    mcpConfig,
  })
  const beginNewSession = newSession.handleNewSession
  const { read: preferredAccount } = usePreferredAccount()
  const readProjectConnection = useReadProjectConnection()

  const [pendingAgentSource, setPendingAgentSource] = useState<{
    /**
     * The lossy-encoded agent's directory for `cwd`, as the server knows it.
     * Null when that agent has never run here; its dirName is then encoded
     * fresh from the cwd, so every provider stays selectable.
     */
    resolving?: boolean
    discoveredDirName: string | null
    cwd: string
  } | null>(null)
  const discoveredDirNameCacheRef = useRef(new Map<string, string | null>())

  const fetchProjects = useCallback(() => loadProjects(), [])

  const resolveDiscoveredDirName = useCallback(async (cwd: string): Promise<string | null> => {
    if (DISCOVERED_DIRNAME_KIND === null) return null
    const cache = discoveredDirNameCacheRef.current
    if (cache.has(cwd)) {
      return cache.get(cwd) ?? null
    }
    const match = findProjectDirNameForCwd(await fetchProjects(), cwd, DISCOVERED_DIRNAME_KIND)
    cache.set(cwd, match)
    return match
  }, [fetchProjects])

  const handleStartNewSession = useCallback(async (dirName: string, cwd?: string, accountAlreadyChosen = false) => {
    // A sidebar entry may only know the project's dirName. The project list
    // knows the real path, and without it there is no cwd to re-encode for
    // another agent, so the provider picker would be stuck on this one.
    const normalizedCwd = cwd
      ?? (await fetchProjects()).find((project) => project.dirName === dirName)?.path
      ?? null
    const project = splitInstanceDirName(dirName)
    const saved = accountAlreadyChosen ? null : readProjectConnection(normalizedCwd)
    const kind = saved?.kind ?? agentKindForDirName(project.nativeDirName)
    beginPermissionDraft?.(kind)
    const canChooseAccount = Boolean(normalizedCwd) || !descriptorFor(kind).dirName.lossy
    const account = saved?.id ?? (!accountAlreadyChosen && canChooseAccount ? preferredAccount(kind) : null) ?? project.instanceId
    if (!normalizedCwd) {
      setPendingAgentSource(null)
      beginNewSession(instanceDirName(account, project.nativeDirName))
      return
    }

    // Starting in the lossy agent's own project re-derives its dirName from
    // the cwd, which normalises a stale one; starting anywhere else has to
    // look it up.
    const startsInLossyKind = kind === DISCOVERED_DIRNAME_KIND
      ? DISCOVERED_DIRNAME_KIND
      : null
    const discoveredDirName = startsInLossyKind ? projectDirNameFor(startsInLossyKind, normalizedCwd) : null
    const source = { discoveredDirName, cwd: normalizedCwd, resolving: !startsInLossyKind }
    setPendingAgentSource(source)
    beginNewSession(instanceDirName(account, discoveredDirName ?? (saved ? projectDirNameFor(kind, normalizedCwd) : project.nativeDirName)), normalizedCwd)
    if (!startsInLossyKind) {
      const match = await resolveDiscoveredDirName(normalizedCwd)
      setPendingAgentSource(current => current === source ? { cwd: normalizedCwd, discoveredDirName: match } : current)
    }
  }, [beginNewSession, beginPermissionDraft, fetchProjects, preferredAccount, readProjectConnection, resolveDiscoveredDirName])

  const handleStartNewFolder = useCallback((cwd: string) => {
    const dirName = projectDirNameFor(defaultAgentKind, cwd)
    void handleStartNewSession(dirName, cwd)
  }, [defaultAgentKind, handleStartNewSession])

  const handlePendingSessionAgentChange = useCallback((agentKind: AgentKind, instance?: string) => {
    if (!pendingAgentSource) return
    beginPermissionDraft?.(agentKind)
    const nextDirName = projectDirNameFor(
      agentKind,
      pendingAgentSource.cwd,
      pendingAgentSource.discoveredDirName ?? undefined,
    )
    const project = splitInstanceDirName(nextDirName)
    beginNewSession(instanceDirName(instance ?? preferredAccount(agentKind) ?? project.instanceId, project.nativeDirName), pendingAgentSource.cwd)
  }, [pendingAgentSource, beginNewSession, beginPermissionDraft, preferredAccount])

  const pendingSessionInfo = useMemo(() => {
    if (!newSession.creatingSession || !pendingDirName) return null
    return {
      dirName: pendingDirName,
      cwd: pendingCwd,
      firstMessage: pendingFirstMessage ?? undefined,
    }
  }, [newSession.creatingSession, pendingDirName, pendingCwd, pendingFirstMessage])

  useEffect(() => {
    if (!pendingDirName) {
      setPendingFirstMessage(null)
      setPendingAgentSource(null)
    }
  }, [pendingDirName])

  return {
    creatingSession: newSession.creatingSession,
    createError: newSession.createError,
    clearCreateError: newSession.clearCreateError,
    createAndSend: newSession.createAndSend,
    cancelCreation: newSession.cancelCreation,
    initialCuriousMode: newSession.initialCuriousMode,
    setInitialCuriousMode: newSession.setInitialCuriousMode,
    initialGoal: newSession.initialGoal,
    setInitialGoal: newSession.setInitialGoal,
    worktreeEnabled: newSession.worktreeEnabled,
    setWorktreeEnabled: newSession.setWorktreeEnabled,
    pendingAccountChange: pendingAgentSource || (pendingDirName && !descriptorFor(agentKindForDirName(pendingDirName)).dirName.lossy)
      ? newSession.setPendingAccount
      : undefined,
    sessionFinalizedRef,
    liveSessionsRefreshRef,
    pendingSessionInfo,
    pendingAgentKindChange: pendingAgentSource && !pendingAgentSource.resolving ? handlePendingSessionAgentChange : undefined,
    handleStartNewSession,
    handleStartNewFolder,
  }
}
