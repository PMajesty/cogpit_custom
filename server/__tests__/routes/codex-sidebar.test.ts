// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { expect, it, vi } from "vitest"
import { getDataRoot, setDataRoot } from "../../config"
import { generalChatsPath } from "../../lib/folders"
import { registerCodexSidebarRoutes } from "../../routes/codex-threads/sidebar"
import { collectRoutes, createMockReqRes, getRouteHandler } from "../http-fixtures"

vi.mock("../../config", async (importOriginal) => {
  const config = await importOriginal<typeof import("../../config")>()
  return { ...config, agentHomeDir: config.getDataRoot }
})
vi.mock("../../agents/runtimes", () => ({
  runtimeFor: () => ({ activity: () => ({ running: false }), listPendingQuestions: () => [], listPendingApprovals: () => [] }),
}))

it("lists app-server chats with no thread source and keeps worker chats hidden", async () => {
  const oldRoot = getDataRoot()
  const root = await mkdtemp(join(tmpdir(), "cogpit-sidebar-"))
  vi.stubEnv("COGPIT_CODEX_SIDEBAR", "1")
  setDataRoot(root)
  try {
    const cwd = generalChatsPath()
    const realProject = { label: "Work", path: root }
    await writeFile(join(root, "codex-sidebar.json"), JSON.stringify({
      projects: [realProject, { label: "General chats", path: cwd }],
      pinned: [],
    }))
    const db = new DatabaseSync(join(root, "state_5.sqlite"))
    try {
      db.exec(`
        CREATE TABLE threads (
          id, name, title, rollout_path, archived, archived_at, source, thread_source,
          attached_thread_parent_id, cwd, project_id, updated_at
        );
        CREATE TABLE project_roots (project_id, path, position);
      `)
      const insert = db.prepare("INSERT INTO threads VALUES (?, ?, NULL, ?, 0, NULL, ?, ?, ?, ?, NULL, 1)")
      const threadCwd = process.platform === "win32" ? "\\\\?\\" + cwd.toUpperCase() : cwd
      insert.run("standalone", "Weekend plans", join(root, "sessions", "standalone.jsonl"), "vscode", null, null, threadCwd)
      insert.run("attached", "Attached chat", join(root, "sessions", "attached.jsonl"), "vscode", null, "standalone", cwd)
      insert.run("worker", "Worker chat", join(root, "sessions", "worker.jsonl"), '{"subagent":"review"}', null, null, cwd)
    } finally { db.close() }

    const { req, res, next } = createMockReqRes("GET", "/")
    const handler = getRouteHandler(collectRoutes(registerCodexSidebarRoutes), "/api/codex-sidebar")
    await handler(req, res, next)
    expect(JSON.parse(res._getData())).toMatchObject({
      projects: [realProject],
      threads: {
        standalone: { name: "Weekend plans", worker: false, projectPath: null, archived: false, relativeFileName: "standalone.jsonl" },
        attached: { worker: true },
        worker: { worker: true },
      },
    })
  } finally {
    setDataRoot(oldRoot)
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  }
})
