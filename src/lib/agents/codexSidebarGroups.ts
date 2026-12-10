import type { CodexSidebarData } from "../../../shared/session/codex-sidebar"
import type { ActiveSessionInfo } from "../../components/LiveSessions/types"
import { instanceDirName, instanceSessionId, splitInstanceDirName, splitInstanceSessionId } from "../../../shared/session/instances"
import { projectDirNameFor } from "@/lib/agents"

export function canonicalThreadId(session: Pick<ActiveSessionInfo, "fileName" | "dirName">, data: CodexSidebarData): string | undefined {
  const { instanceId, nativeDirName } = splitInstanceDirName(session.dirName)
  if (!nativeDirName.startsWith("codex__")) return undefined
  return session.fileName.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi)
    ?.map(id => instanceSessionId(instanceId, id)).find(id => data.threads[id])
}
/** Old continuation files and legacy history stay available through Show archived. */
export function codexSidebarSessions(sessions: readonly ActiveSessionInfo[], data: CodexSidebarData, includeArchived: boolean, includeMissing = false): ActiveSessionInfo[] {
  if (data.projectsEnabled === false) return mergeSwitchedSessions(sessions.filter(row => includeArchived || !row.archived), data, includeArchived)
  const currentThreads = new Set(sessions.filter(s => {
    const id = canonicalThreadId(s, data)
    return id && s.fileName.replace(/\.zst$/, "").endsWith(data.threads[id].fileName)
  }).map(s => canonicalThreadId(s, data)))
  const listed = sessions.flatMap((session) => {
    const { instanceId, nativeDirName } = splitInstanceDirName(session.dirName)
    if (!nativeDirName.startsWith("codex__") || !(data.indexedAccounts ?? ["default"]).includes(instanceId)) return [session]
    const id = canonicalThreadId(session, data)
    const thread = id ? data.threads[id] : undefined
    if (thread?.worker) return []
    const obsolete = thread && !session.fileName.replace(/\.zst$/, "").endsWith(thread.fileName)
    const localArchiveAt = data.archived[session.sessionId] ?? 0
    const keptAt = data.kept[session.sessionId] ?? 0
    const nativeArchiveAt = thread?.archived ? thread.archivedAt : 0
    const marked = Math.max(localArchiveAt, nativeArchiveAt)
    const hasCurrent = currentThreads.has(id) || (includeMissing && thread?.relativeFileName && thread.cwd)
    const archived = Boolean((obsolete && (hasCurrent || !keptAt)) || (marked > keptAt) || (!thread && !keptAt) || (session.archived && !keptAt))
    if (archived && !includeArchived) return []
    const live = thread?.running === undefined ? {} : {
      isActive: thread.running,
      waitingForInput: thread.waitingForInput,
      agentStatus: runningStatus(thread.running, session.agentStatus),
    }
    return [{ ...session, ...live, cwd: thread?.cwd ?? session.cwd, archived, archivedReason: archived ? "manual" as const : undefined }]
  })
  if (includeMissing && !includeArchived) {
    const seen = new Set(listed.map(s => canonicalThreadId(s, data)))
    const dirs = new Map<string, string>()
    for (const thread of Object.values(data.threads)) {
      if (seen.has(thread.id) || thread.archived || thread.worker || !thread.relativeFileName || !thread.cwd) continue
      const { instanceId, nativeId } = splitInstanceSessionId(thread.id)
      const aliases = (thread.fileName.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g) ?? [nativeId]).map(id => instanceSessionId(instanceId, id))
      const archivedAt = Math.max(...aliases.map(id => data.archived[id] ?? 0))
      const keptAt = Math.max(...aliases.map(id => data.kept[id] ?? 0))
      if (archivedAt > keptAt) continue
      let dirName = dirs.get(thread.cwd)
      if (dirName === undefined) {
        dirName = projectDirNameFor("codex", thread.cwd)
        dirs.set(thread.cwd, dirName)
      }
      listed.push({ sessionId: aliases.at(-1)!, dirName: instanceDirName(instanceId, dirName), fileName: thread.relativeFileName,
        projectShortName: "", customTitle: thread.name, cwd: thread.cwd, size: 0, lastModified: thread.updatedAt ?? "",
        isActive: thread.running, waitingForInput: thread.waitingForInput, agentStatus: runningStatus(!!thread.running) })
    }
  }
  return mergeSwitchedSessions(listed, data, includeArchived)
}

function runningStatus(running: boolean, recorded?: ActiveSessionInfo["agentStatus"]): ActiveSessionInfo["agentStatus"] {
  if (!running) return "idle"
  if (!recorded || recorded === "idle" || recorded === "completed" || recorded === "deferred") return "thinking"
  return recorded
}

export function mergeSwitchedSessions(listed: ActiveSessionInfo[], data: CodexSidebarData, includeArchived: boolean): ActiveSessionInfo[] {
  for (const chat of data.switched ?? []) {
    const matches = listed.filter(row => {
      const account = splitInstanceDirName(row.dirName)
      if (!account.nativeDirName.startsWith("codex__") || !chat.accounts.includes(account.instanceId)) return false
      return splitInstanceSessionId(row.threadSessionId ?? row.sessionId).nativeId === chat.nativeId || row.fileName === chat.fileName
    })
    if (!matches.length) continue
    const active = matches.find(row => row.sessionId === chat.sessionId && row.dirName === chat.dirName)
      ?? matches.find(row => row.dirName === chat.dirName && row.fileName === chat.fileName) ?? matches[0]
    const native = data.threads[chat.sessionId] ?? data.threads[instanceSessionId(chat.accounts[0], chat.nativeId)]
    const aliases = chat.fileName.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi) ?? []
    const ids = chat.accounts.flatMap(account => [chat.nativeId, ...aliases].map(id => instanceSessionId(account, id)))
    const archivedAt = Math.max(native?.archived ? native.archivedAt : 0, ...ids.map(id => data.archived[id] ?? 0))
    const keptAt = Math.max(0, ...ids.map(id => data.kept[id] ?? 0))
    const archived = archivedAt > keptAt || (!keptAt && !archivedAt && Boolean(active.archived) && !chat.running)
    const merged = { ...active, sessionId: chat.sessionId, dirName: chat.dirName, fileName: chat.fileName,
      switchedAccount: true, archived, isActive: chat.running,
      waitingForInput: data.threads[chat.sessionId]?.waitingForInput ?? (active.dirName === chat.dirName && active.waitingForInput),
      agentStatus: runningStatus(chat.running),
      crew: active.crew ?? matches.find(row => row.crew)?.crew,
      customTitle: data.names[chat.sessionId] ?? active.customTitle }
    listed = listed.flatMap(row => row === matches[0] ? (archived && !includeArchived ? [] : [merged]) : matches.includes(row) ? [] : [row])
  }
  if (!listed.some(row => row.crew)) return listed
  const visibleId = new Map<string, string>()
  for (const row of listed) {
    if (!row.archived || !visibleId.has(row.sessionId)) visibleId.set(row.sessionId, row.sessionId)
    const account = splitInstanceDirName(row.dirName)
    if (!account.nativeDirName.startsWith("codex__")) continue
    const accounts = data.switched?.find(chat => chat.sessionId === row.sessionId)?.accounts ?? [account.instanceId]
    for (const id of row.fileName.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g) ?? []) {
      for (const owner of accounts) {
        const key = instanceSessionId(owner, id)
        if (!row.archived || !visibleId.has(key)) visibleId.set(key, row.sessionId)
      }
    }
  }
  return listed.map(row => {
    const crew = row.crew
    if (!crew) return row
    return { ...row, crew: { ...crew,
      rootId: visibleId.get(crew.rootId) ?? crew.rootId,
      parentId: visibleId.get(crew.parentId) ?? crew.parentId,
      ...(crew.hostId && { hostId: visibleId.get(crew.hostId) ?? crew.hostId }),
      parentTitle: data.names[crew.parentId] ?? crew.parentTitle,
      rootTitle: data.names[crew.rootId] ?? crew.rootTitle,
    } }
  })
}
const normalizedPath = (path: string) => path.replaceAll("\\", "/").toLowerCase().replace(/\/$/, "")

export function projectLookup(data: CodexSidebarData) {
  type Project = CodexSidebarData["projects"][number]
  if (!data.projects.length) return () => null
  const roots = [...data.projects].sort((a, b) => b.path.length - a.path.length)
    .map(project => ({ project, normalized: normalizedPath(project.path) }))
  const matches = new Map<string, Project | null>()
  return (session: ActiveSessionInfo): Project | null => {
    const id = canonicalThreadId(session, data)
    const nativePath = id ? data.threads[id]?.projectPath : undefined
    if (nativePath === null) return null
    const cwd = normalizedPath(nativePath ?? session.cwd ?? "")
    const known = matches.get(cwd)
    if (known !== undefined) return known
    const project = roots.find(root => cwd === root.normalized || cwd.startsWith(root.normalized + "/"))?.project ?? null
    matches.set(cwd, project)
    return project
  }
}

export function groupByCodexProject(sessions: readonly ActiveSessionInfo[], data: CodexSidebarData) {
  const projectFor = projectLookup(data)
  const groups = new Map<string | null, ActiveSessionInfo[]>()
  for (const session of sessions) {
    const path = projectFor(session)?.path ?? null
    const group = groups.get(path)
    if (group) group.push(session)
    else groups.set(path, [session])
  }
  return groups
}
