// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getDataRoot, setDataRoot } from "../../config"
import { generalChatsPath } from "../../lib/folders"
import { registerCodexSidebarRoutes } from "../../routes/codex-threads/sidebar"
import { collectRoutes, createMockReqRes, getRouteHandler } from "../http-fixtures"

const access = vi.hoisted(() => ({ allowed: true }))
vi.mock("../../edition", () => ({ mayActHostWide: () => access.allowed }))

vi.mock("../../config", async (importOriginal) => {
  const config = await importOriginal<typeof import("../../config")>()
  return { ...config, agentHomeDir: config.getDataRoot }
})

describe("adding sidebar projects", () => {
  let oldRoot: string
  let root: string

  beforeEach(async () => {
    oldRoot = getDataRoot()
    root = await mkdtemp(join(tmpdir(), "cogpit-add-project-"))
    setDataRoot(root)
    access.allowed = true
    vi.stubEnv("COGPIT_CODEX_SIDEBAR", "1")
  })

  afterEach(async () => {
    setDataRoot(oldRoot)
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  async function add(body: unknown) {
    const mock = createMockReqRes("POST", "/", { body: JSON.stringify(body) })
    const handler = getRouteHandler(collectRoutes(registerCodexSidebarRoutes), "/api/codex-sidebar/projects")
    const result = handler(mock.req, mock.res, mock.next)
    mock.sendBody()
    await result
    return mock.res
  }

  it("persists projects without a chat and preserves pins and other preferences", async () => {
    const path = join(root, "New project")
    await mkdir(path)
    const prefs = { projects: [{ path: root, label: "Existing" }], pinned: ["pinned-chat"], custom: true }
    await writeFile(join(root, "codex-sidebar.json"), JSON.stringify(prefs))
    expect((await add({ path }))._getStatus()).toBe(200)
    expect((await add({ path: join(path, ".") }))._getStatus()).toBe(200)
    expect(JSON.parse(await readFile(join(root, "codex-sidebar.json"), "utf8"))).toEqual({
      ...prefs, projects: [...prefs.projects, { path, label: "New project" }],
    })
  })

  it("initializes a missing preference file and keeps simultaneous additions", async () => {
    const paths = [join(root, "One"), join(root, "Two")]
    await Promise.all(paths.map(path => mkdir(path)))
    const results = await Promise.all(paths.map(path => add({ path })))
    expect(results.map(res => res._getStatus())).toEqual([200, 200])
    const prefs = JSON.parse(await readFile(join(root, "codex-sidebar.json"), "utf8"))
    expect(prefs.projects.map((project: { path: string }) => project.path).sort()).toEqual(paths.sort())
    expect(prefs.pinned).toEqual([])
  })

  it("rejects relative, missing, non-folder and reserved paths", async () => {
    expect((await add({ path: "relative" }))._getStatus()).toBe(400)
    expect((await add(null))._getStatus()).toBe(400)
    expect((await add({ path: join(root, "missing") }))._getStatus()).toBe(404)
    const file = join(root, "file.txt")
    await writeFile(file, "data")
    expect((await add({ path: file }))._getStatus()).toBe(400)
    await mkdir(generalChatsPath())
    expect((await add({ path: generalChatsPath() }))._getStatus()).toBe(400)
  })

  it("requires host access and custom navigation", async () => {
    access.allowed = false
    expect((await add({ path: root }))._getStatus()).toBe(403)
    access.allowed = true
    vi.stubEnv("COGPIT_CODEX_SIDEBAR", "0")
    expect((await add({ path: root }))._getStatus()).toBe(404)
  })

  it("preserves unreadable preference content instead of overwriting it", async () => {
    await writeFile(join(root, "codex-sidebar.json"), "broken json")
    expect((await add({ path: root }))._getStatus()).toBe(500)
    expect(await readFile(join(root, "codex-sidebar.json"), "utf8")).toBe("broken json")
  })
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
