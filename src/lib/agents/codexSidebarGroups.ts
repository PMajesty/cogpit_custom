import type { CodexSidebarData } from "../../../shared/session/codex-sidebar"
import type { ActiveSessionInfo } from "../../components/LiveSessions/types"
import { projectDirNameFor } from "@/lib/agents"

export function canonicalThreadId(fileName: string, data: CodexSidebarData): string | undefined {
  return fileName.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g)?.find((id) => data.threads[id])
}
/** Old continuation files and legacy history stay available through Show archived. */
export function codexSidebarSessions(sessions: readonly ActiveSessionInfo[], data: CodexSidebarData, includeArchived: boolean, includeMissing = false): ActiveSessionInfo[] {
  const currentThreads = new Set(sessions.filter(s => {
    const id = s.dirName.startsWith("codex__") ? canonicalThreadId(s.fileName, data) : undefined
    return id && s.fileName.replace(/\.zst$/, "").endsWith(data.threads[id].fileName)
  }).map(s => canonicalThreadId(s.fileName, data)))
  const listed = sessions.flatMap((session) => {
    if (!session.dirName.startsWith("codex__")) return [session]
    const id = canonicalThreadId(session.fileName, data)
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
      agentStatus: thread.waitingForInput ? "deferred" as const : thread.running ? session.agentStatus === "idle" || session.agentStatus === "completed" ? "thinking" as const : session.agentStatus : "idle" as const,
    }
    return [{ ...session, ...live, cwd: thread?.cwd ?? session.cwd, archived, archivedReason: archived ? "manual" as const : undefined }]
  })
  if (includeMissing && !includeArchived) {
    const seen = new Set(listed.map(s => canonicalThreadId(s.fileName, data)))
    for (const thread of Object.values(data.threads)) {
      if (seen.has(thread.id) || thread.archived || thread.worker || !thread.relativeFileName || !thread.cwd) continue
      const aliases = thread.fileName.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g) ?? [thread.id]
      const archivedAt = Math.max(...aliases.map(id => data.archived[id] ?? 0))
      const keptAt = Math.max(...aliases.map(id => data.kept[id] ?? 0))
      if (archivedAt > keptAt) continue
      listed.push({ sessionId: aliases.at(-1)!, dirName: projectDirNameFor("codex", thread.cwd), fileName: thread.relativeFileName,
        projectShortName: "", customTitle: thread.name, cwd: thread.cwd, size: 0, lastModified: thread.updatedAt ?? "",
        isActive: thread.running, agentStatus: thread.waitingForInput ? "deferred" : thread.running ? "thinking" : "idle" })
    }
  }
  const visibleId = new Map<string, string>()
  for (const row of listed) {
    if (!row.archived || !visibleId.has(row.sessionId)) visibleId.set(row.sessionId, row.sessionId)
    if (!row.dirName.startsWith("codex__")) continue
    for (const id of row.fileName.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g) ?? []) {
      if (!row.archived || !visibleId.has(id)) visibleId.set(id, row.sessionId)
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
export function codexProjectFor(session: ActiveSessionInfo, data: CodexSidebarData): string | null {
  const id = canonicalThreadId(session.fileName, data)
  const nativePath = id ? data.threads[id]?.projectPath : undefined
  if (nativePath === null) return null
  const cwd = (nativePath ?? session.cwd ?? "").replaceAll("\\", "/").toLowerCase().replace(/\/$/, "")
  return [...data.projects].sort((a, b) => b.path.length - a.path.length).find((project) => {
    const path = project.path.replaceAll("\\", "/").toLowerCase().replace(/\/$/, "")
    return cwd === path || cwd.startsWith(path + "/")
  })?.path ?? null
}
