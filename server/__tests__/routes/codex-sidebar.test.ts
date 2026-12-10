// @vitest-environment node
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { ChildProcess } from "node:child_process"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getDataRoot, setDataRoot } from "../../config"
import { generalChatsPath } from "../../lib/folders"
import { setSessionsArchived } from "../../lib/sessionArchive"
import { activeProcesses } from "../../processRegistry"
import { dirs } from "../../helpers"
import { orchestrationStore } from "../../orchestration/storage"
import { instanceSessionId } from "../../../shared/session/instances"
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
const activity = vi.hoisted(() => ({ running: [] as string[], questions: [] as string[] }))
vi.mock("../../agents/runtimes", () => ({
  runtimeFor: () => ({
    listActive: () => activity.running.map(sessionId => ({ sessionId })),
    listPendingQuestions: () => activity.questions.map(sessionId => ({ sessionId })),
    listPendingApprovals: () => [],
  }),
}))

it("lists native chats and revalidates changes from the database, preferences and runtime", async () => {
  const oldRoot = getDataRoot()
  const oldConfigDir = dirs.SESSION_CONFIG_DIR
  const root = await mkdtemp(join(tmpdir(), "cogpit-sidebar-"))
  vi.stubEnv("COGPIT_CODEX_SIDEBAR", "1")
  setDataRoot(root)
  dirs.SESSION_CONFIG_DIR = join(root, "session-config")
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

    const handler = getRouteHandler(collectRoutes(registerCodexSidebarRoutes), "/api/codex-sidebar")
    let tag = ""
    async function read() {
      const { req, res, next } = createMockReqRes("GET", "/", { headers: { "if-none-match": tag } })
      await handler(req, res, next)
      tag = res._getHeaders().ETag
      return res
    }
    const res = await read()
    expect(JSON.parse(res._getData())).toMatchObject({
      projects: [realProject],
      threads: {
        standalone: { name: "Weekend plans", worker: false, projectPath: null, archived: false, relativeFileName: "standalone.jsonl" },
        attached: { worker: true },
        worker: { worker: true },
      },
    })
    expect((await read())._getStatus()).toBe(304)
    activity.running.push("standalone")
    expect(JSON.parse((await read())._getData()).threads.standalone.running).toBe(true)
    activity.questions.push("standalone")
    expect(JSON.parse((await read())._getData()).threads.standalone.waitingForInput).toBe(true)
    activeProcesses.set("worker", new ChildProcess())
    expect(JSON.parse((await read())._getData()).threads.worker.running).toBe(true)
    await setSessionsArchived(["standalone"], true, { now: 777 })
    expect(JSON.parse((await read())._getData()).archived.standalone).toBe(777)
    await writeFile(join(root, "codex-sidebar.json"), JSON.stringify({ projects: [], pinned: ["worker"] }))
    expect(JSON.parse((await read())._getData()).pinned).toEqual(["worker"])
    const editor = new DatabaseSync(join(root, "state_5.sqlite"))
    try { editor.prepare("UPDATE threads SET name = ? WHERE id = ?").run("Renamed", "standalone") }
    finally { editor.close() }
    expect(JSON.parse((await read())._getData()).names.standalone).toBe("Renamed")
    expect((await read())._getStatus()).toBe(304)
    for (const id of ["first", "second"]) {
      const homeDir = join(root, id)
      await mkdir(homeDir)
      await copyFile(join(root, "state_5.sqlite"), join(homeDir, "state_5.sqlite"))
      orchestrationStore().putInstance({ id, agent: "codex", label: id, homeDir, createdAt: 1 })
      const profile = new DatabaseSync(join(homeDir, "state_5.sqlite"))
      try { profile.prepare("UPDATE threads SET name=? WHERE id='standalone'").run(id) } finally { profile.close() }
    }
    await rm(join(root, "state_5.sqlite"))
    const named = JSON.parse((await read())._getData())
    expect(named.indexedAccounts.sort()).toEqual(["first", "second"])
    expect(named.names[instanceSessionId("first", "standalone")]).toBe("first")
    expect(named.names[instanceSessionId("second", "standalone")]).toBe("second")
    expect(named.names.standalone).toBeUndefined()
  } finally {
    activity.running = []
    activity.questions = []
    activeProcesses.delete("worker")
    dirs.SESSION_CONFIG_DIR = oldConfigDir
    setDataRoot(oldRoot)
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  }
})
