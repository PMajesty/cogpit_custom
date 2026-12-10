import { currentAccountRollout } from "../../agents/accountSwitchHistory"
import { orchestrationStore } from "../../orchestration/storage"
import { storeForPath } from "../../agents"
import { instanceDirName, instanceSessionId } from "../../../shared/session/instances"
import { existsSync, readFileSync } from "node:fs"
import { stat } from "node:fs/promises"
import { join, basename, relative, isAbsolute } from "node:path"
import { openDatabase, type SqliteDatabase } from "../../orchestration/database"
import { agentHomeDir, getDataRoot } from "../../config"
import { readArchive } from "../../lib/sessionArchive"
import { absoluteFolderPath, isGeneralChatsPath } from "../../lib/folders"
import { prepareJsonWithEtag } from "../../lib/jsonEtag"
import { readJsonBody, sendJson, type UseFn } from "../../http"
import type { CodexSidebarData } from "../../../shared/session/codex-sidebar"
import { runtimeFor } from "../../agents/runtimes"
import { activeProcesses } from "../../processRegistry"
import { mayActHostWide } from "../../edition"
import { writeOwnerOnlyJson } from "../../atomicJsonFile"
import { RouteError } from "../../lib/routeError"

type SidebarPreferences = Record<string, unknown> & Pick<CodexSidebarData, "projects" | "pinned">

// Read the projection as one SQLite value. Unchanged polls compare it without creating
// a JS object and normalizing paths for every historical chat.
const threadFields = ["id", "name", "title", "rollout_path", "archived", "archived_at", "source", "thread_source", "attached_thread_parent_id", "cwd", "project_id", "updated_at"]
const threadSnapshotSql = `SELECT json_group_array(json_object(${threadFields.map(field => `'${field}', ${field}`).join(", ")})) AS snapshot FROM threads`

function accountSnapshot(instanceId: string, home: string) {
  const index = join(home, "state_5.sqlite")
  if (!existsSync(index)) return []
  let db: SqliteDatabase | undefined
  try {
    db = openDatabase(index, { readOnly: true })
    const threads = String(db.prepare(threadSnapshotSql).get()?.snapshot ?? "[]")
    const roots = db.prepare("SELECT project_id, path FROM project_roots WHERE position=0").all()
    const runtime = runtimeFor("codex", instanceId)
    const waiting = [...runtime.listPendingQuestions(), ...runtime.listPendingApprovals(), ...(runtime.listPendingPlans?.() ?? [])].map(request => request.sessionId)
    return [{ instanceId, home, threads, roots, waiting, running: runtime.listActive().map(turn => turn.sessionId) }]
  } catch (error) {
    console.warn("[codex-sidebar] Account index unavailable:", instanceId, error instanceof Error ? error.message : String(error))
    return []
  } finally { db?.close() }
}

function readPreferences(): SidebarPreferences {
  let prefs: SidebarPreferences
  try {
    prefs = JSON.parse(readFileSync(join(getDataRoot(), "codex-sidebar.json"), "utf8"))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { projects: [], pinned: [] }
    throw error
  }
  if (!prefs || !Array.isArray(prefs.projects) || !Array.isArray(prefs.pinned)
    || !prefs.projects.every(project => project && typeof project.path === "string" && typeof project.label === "string")
    || !prefs.pinned.every(id => typeof id === "string")) {
    throw new Error("Invalid sidebar preferences; existing settings were preserved")
  }
  return prefs
}

// Serialize read/modify/write so simultaneous additions keep both projects.
let projectWrite: Promise<unknown> = Promise.resolve()

/** Local navigation preferences; the Codex database is always opened read-only. */
export function registerCodexSidebarRoutes(use: UseFn): void {
  let cached: { snapshots: string[]; settings: string; send: ReturnType<typeof prepareJsonWithEtag> } | undefined
  use("/api/codex-sidebar/projects", async (req, res, next) => {
    if (req.method !== "POST") return next()
    if (process.env.COGPIT_CODEX_SIDEBAR !== "1") return sendJson(res, 404, { error: "Project navigation is unavailable" })
    if (!mayActHostWide(req)) return sendJson(res, 403, { error: "Host access required" })
    try {
      const body = await readJsonBody<{ path?: unknown }>(req)
      const path = absoluteFolderPath(body?.path, "path")
      if (!(await stat(path)).isDirectory()) return sendJson(res, 400, { error: "Choose a folder for the project" })
      if (isGeneralChatsPath(path)) return sendJson(res, 400, { error: "Choose a project folder outside general chats" })
      const write = projectWrite.catch(() => {}).then(async () => {
        const prefs = readPreferences()
        const existing = prefs.projects.find(project => relative(project.path, path) === "")
        if (existing) return existing
        const project = { path, label: basename(path) || path }
        await writeOwnerOnlyJson(join(getDataRoot(), "codex-sidebar.json"), { ...prefs, projects: [...prefs.projects, project] })
        return project
      })
      projectWrite = write
      sendJson(res, 200, await write)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      const status = error instanceof RouteError ? error.status : (error as { statusCode?: number }).statusCode ?? (code === "ENOENT" || code === "ENOTDIR" ? 404 : code === "EACCES" || code === "EPERM" ? 403 : 500)
      sendJson(res, status, { error: error instanceof Error ? error.message : "Could not add project" })
    }
  })
  use("/api/codex-sidebar", async (req, res, next) => {
    if (req.method !== "GET") return next()
    const projectsEnabled = process.env.COGPIT_CODEX_SIDEBAR === "1"
    try {
      const switchedBindings = mayActHostWide(req) ? orchestrationStore().switchedAccounts("codex") : []
      if (!projectsEnabled && !switchedBindings.length) return sendJson(res, 200, null)
      const archive = await readArchive()
      const prefs = readPreferences()
      const profiles = mayActHostWide(req) ? orchestrationStore().instances().filter(profile => profile.agent === "codex" && !profile.retired) : []
      const accounts = [{ id: "default", homeDir: agentHomeDir("codex") }, ...profiles]
        .flatMap(account => accountSnapshot(account.id, account.homeDir))
      const switched = (await Promise.all(switchedBindings.map(async ({ binding, accounts }) => {
        const filePath = await currentAccountRollout(binding)
        const owner = storeForPath(filePath)
        const root = owner?.sessionsRoot()
        if (!binding.nativeSessionId || !binding.cwd || !filePath || !root || !owner) return []
        const project = owner.descriptor.dirName.encode(binding.cwd)
        return [{ nativeId: binding.nativeSessionId, sessionId: binding.sessionId, accounts,
          running: runtimeFor(binding.agent, binding.instanceId).activity(binding.sessionId).running || activeProcesses.has(binding.sessionId),
          dirName: instanceDirName(binding.instanceId, project),
          fileName: relative(root, filePath).replaceAll("\\", "/") }]
      }))).flat()
      const settings = JSON.stringify([projectsEnabled, switched, getDataRoot(), prefs.projects, prefs.pinned,
        accounts.map(({ threads: _, ...metadata }) => metadata), [...archive.archived], [...archive.kept], [...activeProcesses.keys()]])
      const snapshots = accounts.map(account => account.threads)
      if (cached?.settings === settings && cached.snapshots.length === snapshots.length && snapshots.every((value, i) => value === cached!.snapshots[i])) return cached.send(req, res)

      const projects: CodexSidebarData["projects"] = prefs.projects.filter((project: { path: string }) => !isGeneralChatsPath(project.path))
      const result: CodexSidebarData = {
        ...(!projectsEnabled && { projectsEnabled: false }), projects, indexedAccounts: accounts.map(account => account.instanceId), pinned: prefs.pinned, threads: {}, names: {}, switched,
        archived: Object.fromEntries(archive.archived), kept: Object.fromEntries(archive.kept),
      }
      const projectRoots = [...projects].sort((a, b) => b.path.length - a.path.length)
      for (const { instanceId, home, threads, roots: rootRows, waiting: pending, running: active } of accounts) {
        const waiting = new Set(pending)
        const running = new Set(active)
        const roots = new Map(rootRows.map(row => [String(row.project_id), String(row.path)]))
        const sessionsRoot = join(home, "sessions")
        const rows: Record<string, string | number | null>[] = JSON.parse(threads)
        for (const row of rows) {
          const id = instanceSessionId(instanceId, String(row.id))
          const name = String(row.name || row.title || "Untitled chat")
          const rawPath = String(row.rollout_path)
          const cleanPath = rawPath.startsWith("\\\\?\\") ? rawPath.slice(4) : rawPath
          const rawCwd = String(row.cwd)
          const cwd = rawCwd.startsWith("\\\\?\\") ? rawCwd.slice(4) : rawCwd
          const projectPath = isGeneralChatsPath(cwd) ? null : roots.get(String(row.project_id)) ?? projectRoots.find(project => cwd.toLowerCase() === project.path.toLowerCase() || cwd.toLowerCase().startsWith(project.path.toLowerCase() + "\\"))?.path ?? null
          const relativeFileName = relative(sessionsRoot, cleanPath).replaceAll("\\", "/")
          const fileName = basename(String(row.rollout_path).replaceAll("\\", "/")).replace(/\.zst$/, "")
          result.threads[id] = {
            running: running.has(id) || activeProcesses.has(id),
            waitingForInput: waiting.has(id),
            id, name, fileName, archived: Boolean(row.archived), archivedAt: Number(row.archived_at || (row.archived ? 0.001 : 0)) * 1000,
            // App-server user chats can lack thread_source and use the extension source.
            worker: Boolean(row.attached_thread_parent_id) || (row.thread_source == null ? row.source !== "vscode" : row.thread_source !== "user"),
            cwd, projectPath,
            updatedAt: new Date(Number(row.updated_at) * 1000).toISOString(),
            ...(!relativeFileName.startsWith("../") && !isAbsolute(relativeFileName) && /\.jsonl(?:\.zst)?$/.test(relativeFileName) ? { relativeFileName: relativeFileName.replace(/\.zst$/, "") } : {}),
          }
          result.names[id] = name
          for (const alias of fileName.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g) ?? []) result.names[instanceSessionId(instanceId, alias)] = name
        }
      }
      for (const chat of switched) {
        const name = chat.accounts.map(account => result.names[instanceSessionId(account, chat.nativeId)]).find(Boolean)
        if (!name) continue
        for (const account of chat.accounts) {
          result.names[instanceSessionId(account, chat.nativeId)] = name
          for (const alias of chat.fileName.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi) ?? []) result.names[instanceSessionId(account, alias)] = name
        }
      }
      cached = { snapshots, settings, send: prepareJsonWithEtag(result) }
      cached.send(req, res)
    } catch (error) {
      console.warn("[codex-sidebar] Native navigation unavailable:", error instanceof Error ? error.message : String(error))
      sendJson(res, 503, { error: "Native navigation temporarily unavailable" })
    }
  })
}
