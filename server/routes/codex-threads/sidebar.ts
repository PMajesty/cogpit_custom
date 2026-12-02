import { readFileSync } from "node:fs"
import { join, basename, relative, isAbsolute } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { agentHomeDir, getDataRoot } from "../../config"
import { readArchive } from "../../lib/sessionArchive"
import { isGeneralChatsPath } from "../../lib/folders"
import { sendJson, type UseFn } from "../../http"
import type { CodexSidebarData } from "../../../shared/session/codex-sidebar"
import { runtimeFor } from "../../agents/runtimes"

/** Local navigation preferences; the Codex database is always opened read-only. */
export function registerCodexSidebarRoutes(use: UseFn): void {
  use("/api/codex-sidebar", async (req, res, next) => {
    if (req.method !== "GET") return next()
    if (process.env.COGPIT_CODEX_SIDEBAR !== "1") return sendJson(res, 200, null)
    let db: DatabaseSync | undefined
    try {
      const prefs = JSON.parse(readFileSync(join(getDataRoot(), "codex-sidebar.json"), "utf8"))
      db = new DatabaseSync(join(agentHomeDir("codex"), "state_5.sqlite"), { readOnly: true })
      const rows = db.prepare("SELECT id, name, title, rollout_path, archived, archived_at, source, thread_source, attached_thread_parent_id, cwd, project_id, updated_at FROM threads").all()
      const roots = new Map(db.prepare("SELECT project_id, path FROM project_roots WHERE position=0").all().map(row => [String(row.project_id), String(row.path)]))
      const archive = await readArchive()
      const projects: CodexSidebarData["projects"] = prefs.projects.filter((project: { path: string }) => !isGeneralChatsPath(project.path))
      const result: CodexSidebarData = {
        projects, pinned: prefs.pinned, threads: {}, names: {},
        archived: Object.fromEntries(archive.archived), kept: Object.fromEntries(archive.kept),
      }
      const projectRoots = [...projects].sort((a, b) => b.path.length - a.path.length)
      const runtime = runtimeFor("codex")
      for (const row of rows) {
        const id = String(row.id)
        const name = String(row.name || row.title || "Untitled chat")
        const rawPath = String(row.rollout_path)
        const cleanPath = rawPath.startsWith("\\\\?\\") ? rawPath.slice(4) : rawPath
        const rawCwd = String(row.cwd)
        const cwd = rawCwd.startsWith("\\\\?\\") ? rawCwd.slice(4) : rawCwd
        const projectPath = isGeneralChatsPath(cwd) ? null : roots.get(String(row.project_id)) ?? projectRoots.find(project => cwd.toLowerCase() === project.path.toLowerCase() || cwd.toLowerCase().startsWith(project.path.toLowerCase() + "\\"))?.path ?? null
        const relativeFileName = relative(join(agentHomeDir("codex"), "sessions"), cleanPath).replaceAll("\\", "/")
        const fileName = basename(String(row.rollout_path).replaceAll("\\", "/")).replace(/\.zst$/, "")
        result.threads[id] = {
          running: runtime.activity(id).running,
          waitingForInput: !!(runtime.listPendingQuestions(id).length || runtime.listPendingApprovals(id).length || runtime.listPendingPlans?.(id).length),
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
      res.setHeader("Cache-Control", "no-store")
      sendJson(res, 200, result)
    } catch (error) {
      console.warn("[codex-sidebar] Native navigation unavailable:", error instanceof Error ? error.message : String(error))
      sendJson(res, 200, null)
    } finally { db?.close() }
  })
}
