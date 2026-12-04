import { readFileSync } from "node:fs"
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
  let cached: { threads: string; settings: string; send: ReturnType<typeof prepareJsonWithEtag> } | undefined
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
    if (process.env.COGPIT_CODEX_SIDEBAR !== "1") return sendJson(res, 200, null)
    let db: SqliteDatabase | undefined
    try {
      const archive = await readArchive()
      const prefs = readPreferences()
      const home = agentHomeDir("codex")
      db = openDatabase(join(home, "state_5.sqlite"), { readOnly: true })
      const threads = String(db.prepare(threadSnapshotSql).get()!.snapshot)
      const rootRows = db.prepare("SELECT project_id, path FROM project_roots WHERE position=0").all()
      const runtime = runtimeFor("codex")
      const waiting = new Set([
        ...runtime.listPendingQuestions(), ...runtime.listPendingApprovals(), ...(runtime.listPendingPlans?.() ?? []),
      ].map(request => request.sessionId))
      // Native turns and legacy subprocesses are the two sources of running activity in codexRuntime.
      const running = new Set([...runtime.listActive().map(turn => turn.sessionId), ...activeProcesses.keys()])
      const settings = JSON.stringify([home, getDataRoot(), rootRows, prefs.projects, prefs.pinned,
        [...archive.archived], [...archive.kept], [...waiting], [...running]])
      if (cached?.threads === threads && cached.settings === settings) return cached.send(req, res)

      const roots = new Map(rootRows.map(row => [String(row.project_id), String(row.path)]))
      const projects: CodexSidebarData["projects"] = prefs.projects.filter((project: { path: string }) => !isGeneralChatsPath(project.path))
      const result: CodexSidebarData = {
        projects, pinned: prefs.pinned, threads: {}, names: {},
        archived: Object.fromEntries(archive.archived), kept: Object.fromEntries(archive.kept),
      }
      const projectRoots = [...projects].sort((a, b) => b.path.length - a.path.length)
      const sessionsRoot = join(home, "sessions")
      const rows: Record<string, string | number | null>[] = JSON.parse(threads)
      for (const row of rows) {
        const id = String(row.id)
        const name = String(row.name || row.title || "Untitled chat")
        const rawPath = String(row.rollout_path)
        const cleanPath = rawPath.startsWith("\\\\?\\") ? rawPath.slice(4) : rawPath
        const rawCwd = String(row.cwd)
        const cwd = rawCwd.startsWith("\\\\?\\") ? rawCwd.slice(4) : rawCwd
        const projectPath = isGeneralChatsPath(cwd) ? null : roots.get(String(row.project_id)) ?? projectRoots.find(project => cwd.toLowerCase() === project.path.toLowerCase() || cwd.toLowerCase().startsWith(project.path.toLowerCase() + "\\"))?.path ?? null
        const relativeFileName = relative(sessionsRoot, cleanPath).replaceAll("\\", "/")
        const fileName = basename(String(row.rollout_path).replaceAll("\\", "/")).replace(/\.zst$/, "")
        result.threads[id] = {
          running: running.has(id),
          waitingForInput: waiting.has(id),
          id, name, fileName, archived: Boolean(row.archived), archivedAt: Number(row.archived_at || (row.archived ? 0.001 : 0)) * 1000,
          // App-server user chats can lack thread_source and use the extension source.
          worker: Boolean(row.attached_thread_parent_id) || (row.thread_source == null ? row.source !== "vscode" : row.thread_source !== "user"),
          cwd, projectPath,
          updatedAt: new Date(Number(row.updated_at) * 1000).toISOString(),
          ...(!relativeFileName.startsWith("../") && !isAbsolute(relativeFileName) && /\.jsonl(?:\.zst)?$/.test(relativeFileName) ? { relativeFileName: relativeFileName.replace(/\.zst$/, "") } : {}),
        }
        result.names[id] = name
        for (const alias of fileName.match(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g) ?? []) result.names[alias] = name
      }
      cached = { threads, settings, send: prepareJsonWithEtag(result) }
      cached.send(req, res)
    } catch (error) {
      console.warn("[codex-sidebar] Native navigation unavailable:", error instanceof Error ? error.message : String(error))
      sendJson(res, 503, { error: "Native navigation temporarily unavailable" })
    } finally { db?.close() }
  })
}
