import { describe, expect, it } from "vitest"
import { groupByCodexProject, codexSidebarSessions } from "@/lib/agents/codexSidebarGroups"
import type { CodexSidebarData } from "../../../../shared/session/codex-sidebar"
import type { ActiveSessionInfo } from "../types"
import { instanceDirName, instanceSessionId, splitInstanceDirName } from "../../../../shared/session/instances"
import { foldCrewRows } from "../crew"

const root = "00000000-0000-4000-8000-000000000001"
const alias = "00000000-0000-4000-8000-000000000002"
const file = `rollout-${root}_${alias}.jsonl`
const data: CodexSidebarData = {
  projects: [{ label: "Work", path: "C:\\Work" }, { label: "app", path: "C:\\Work\\app" }],
  pinned: [root], threads: { [root]: { id: root, name: "Current chat", fileName: file, archived: false, archivedAt: 0, worker: false } },
  names: {}, archived: {}, kept: {},
}
const session: ActiveSessionInfo = { sessionId: alias, dirName: "codex__project", fileName: `2026/11/30/${file}`, projectShortName: "app", cwd: "C:\\Work\\app\\src", size: 5, lastModified: "2026-11-30T12:00:00Z" }

describe("Codex sidebar navigation", () => {
  it("keeps a worker attached to its parent's current continuation and names that parent", () => {
    const worker: ActiveSessionInfo = { ...session, sessionId: "helper", dirName: "other-project", fileName: "helper.jsonl", crew: { rootId: root, parentId: root, startedAt: 1 } }
    const named = { ...data, names: { [root]: "Porter" } }
    const rows = codexSidebarSessions([session, worker], named, false)
    expect(rows[1].crew).toMatchObject({ rootId: alias, parentId: alias, parentTitle: "Porter", rootTitle: "Porter" })
    expect(foldCrewRows(rows).crewOf.get(alias)?.map(row => row.sessionId)).toEqual(["helper"])
    expect(worker.crew?.parentId).toBe(root)
  })

  it("does not redirect a worker to an archived continuation when the current parent is visible", () => {
    const old = { ...session, fileName: `rollout-${root}.jsonl`, sessionId: root }
    const worker: ActiveSessionInfo = { ...session, sessionId: "helper", dirName: "other-project", fileName: "helper.jsonl", crew: { rootId: root, parentId: root, startedAt: 1 } }
    const rows = codexSidebarSessions([session, old, worker], data, true)
    expect(rows[2].crew?.parentId).toBe(alias)
  })

  it("uses current runtime state for a continuation instead of its last recorded thought", () => {
    const paused = { ...data, threads: { [root]: { ...data.threads[root], running: false } } }
    expect(codexSidebarSessions([{ ...session, agentStatus: "thinking", isActive: true }], paused, false)[0]).toMatchObject({ isActive: false, agentStatus: "idle" })
    const active: CodexSidebarData = { ...data, threads: { [root]: { ...data.threads[root], running: true } } }
    expect(codexSidebarSessions([{ ...session, agentStatus: "completed", isActive: false }], active, false)[0]).toMatchObject({ isActive: true, agentStatus: "thinking" })
    active.threads[root] = { ...active.threads[root], waitingForInput: true }
    const waiting = codexSidebarSessions([session], active, false)[0]
    expect(waiting).toMatchObject({ waitingForInput: true, agentStatus: "thinking" })
    active.threads[root].waitingForInput = false
    expect(codexSidebarSessions([{ ...waiting, agentStatus: "deferred" }], active, false)[0])
      .toMatchObject({ waitingForInput: false, agentStatus: "thinking" })
  })
  it("includes a current Codex chat omitted from the recent transcript page", () => {
    const full = { ...data, threads: { [root]: { ...data.threads[root], cwd: "C:\\Work\\app", relativeFileName: `2026/11/30/${file}`, updatedAt: "2026-11-30T12:00:00Z" } } }
    expect(codexSidebarSessions([], full, false, true).map(s => s.sessionId)).toEqual([alias])
    expect(codexSidebarSessions([], { ...full, archived: { [alias]: 100 } }, false, true)).toEqual([])
  })
  it("keeps the current continuation and puts obsolete copies behind the archive filter", () => {
    const old = { ...session, fileName: `2026/11/29/rollout-${root}.jsonl`, sessionId: root }
    expect(codexSidebarSessions([old, session], data, false).map(s => s.sessionId)).toEqual([alias])
    expect(codexSidebarSessions([old, session], data, true)[0].archived).toBe(true)
    expect(codexSidebarSessions([old], { ...data, kept: { [root]: 20 } }, false)).toHaveLength(1)
  })
  it("keeps legacy files accessible through the archive filter and allows restoring them", () => {
    const legacy = { ...session, fileName: "rollout-legacy.jsonl", sessionId: "legacy" }
    expect(codexSidebarSessions([legacy], data, false)).toEqual([])
    expect(codexSidebarSessions([legacy], data, true)).toHaveLength(1)
    expect(codexSidebarSessions([legacy], { ...data, kept: { legacy: 20 } }, false)).toHaveLength(1)
  })
  it("does not duplicate a restored old file when its current continuation exists", () => {
    const old = { ...session, fileName: `2026/11/29/rollout-${root}.jsonl`, sessionId: root }
    const restored = { ...data, kept: { [root]: 20 } }
    expect(codexSidebarSessions([old, session], restored, false)).toEqual([expect.objectContaining({ sessionId: alias })])
    expect(codexSidebarSessions([old, session], restored, true)[0].archived).toBe(true)
    const full = { ...restored, threads: { [root]: { ...data.threads[root], cwd: session.cwd, relativeFileName: session.fileName } } }
    expect(codexSidebarSessions([old], full, false, true).map(s => s.sessionId)).toEqual([alias])
  })
  it("combines original, continuation and live account row, retaining independent chats and crew", () => {
    const target = "account-two"
    const activeId = instanceSessionId(target, root)
    const dirName = instanceDirName(target, session.dirName)
    const chat = { nativeId: root, sessionId: activeId, dirName, fileName: session.fileName, accounts: ["default", target], running: true }
    const switched = { ...data, names: { [activeId]: "Porter" }, switched: [chat] }
    const cross = { ...session, dirName, sessionId: instanceSessionId(target, alias) }
    const working = { ...cross, sessionId: activeId, fileName: root + ".jsonl", isActive: true }
    const other = { ...cross, dirName: instanceDirName("other", session.dirName), sessionId: instanceSessionId("other", root) }
    const worker = { ...session, sessionId: "helper", dirName: "other-project", fileName: "helper.jsonl", crew: { rootId: root, parentId: root, startedAt: 1 } }
    const all = [session, cross, working, other, worker]
    const rows = codexSidebarSessions(all, switched, false)
    expect(rows.map(row => row.sessionId)).toEqual([activeId, other.sessionId, "helper"])
    expect(rows[0]).toMatchObject({ fileName: session.fileName, customTitle: "Porter", isActive: true, agentStatus: "thinking" })
    expect(rows[2].crew?.rootId).toBe(activeId)
    const archived = { ...switched, archived: { [activeId]: 10 } }
    expect(codexSidebarSessions(all, archived, false).map(row => row.sessionId)).not.toContain(activeId)
    expect(codexSidebarSessions(all, archived, true).filter(row => row.sessionId === activeId)).toEqual([expect.objectContaining({ archived: true })])
    expect(codexSidebarSessions(all, { ...archived, kept: { [root]: 12 } }, false)[0].archived).toBe(false)
  })
  it("keeps projects and missing continuation rows separate when two account indexes share native IDs", () => {
    const accounts = ["first", "second"]
    const sidebar: CodexSidebarData = { ...data, indexedAccounts: accounts, threads: {} }
    for (const [i, account] of accounts.entries()) {
      const id = instanceSessionId(account, root)
      sidebar.threads[id] = { ...data.threads[root], id, name: account, cwd: data.projects[i].path,
        projectPath: data.projects[i].path, relativeFileName: session.fileName }
    }
    const rows = codexSidebarSessions([], sidebar, false, true)
    expect(rows.map(row => row.sessionId)).toEqual(accounts.map(account => instanceSessionId(account, alias)))
    expect(rows.map(row => splitInstanceDirName(row.dirName).instanceId)).toEqual(accounts)
    expect([...groupByCodexProject(rows, sidebar).keys()]).toEqual(data.projects.map(project => project.path))
    sidebar.threads[instanceSessionId("second", root)].archived = true
    sidebar.threads[instanceSessionId("second", root)].archivedAt = 1
    expect(codexSidebarSessions(rows, sidebar, false).map(row => row.customTitle)).toEqual(["first"])
  })
  it("uses the latest archive or restore choice", () => {
    const archived = { ...data, threads: { [root]: { ...data.threads[root], archived: true, archivedAt: 10 } } }
    expect(codexSidebarSessions([session], archived, false)).toHaveLength(0)
    expect(codexSidebarSessions([session], { ...archived, kept: { [alias]: 20 } }, false)).toHaveLength(1)
    expect(codexSidebarSessions([session], { ...archived, kept: { [alias]: 20 }, archived: { [alias]: 30 } }, false)).toHaveLength(0)
  })
  it("groups paths under their closest project without matching a sibling prefix", () => {
    const projectFor = (row: typeof session, sidebar: typeof data) => [...groupByCodexProject([row], sidebar).keys()][0]
    expect(projectFor(session, data)).toBe("C:\\Work\\app")
    expect(projectFor({ ...session, cwd: "C:\\Workshop" }, data)).toBeNull()
    expect(projectFor(session, { ...data, threads: { [root]: { ...data.threads[root], projectPath: null } } })).toBeNull()
    expect(projectFor(session, { ...data, threads: { [root]: { ...data.threads[root], projectPath: "C:\\Work" } } })).toBe("C:\\Work")
  })
  it("keeps worker chats out of the main list and leaves other agents alone", () => {
    const worker = { ...data, threads: { [root]: { ...data.threads[root], worker: true } } }
    expect(codexSidebarSessions([session], worker, true)).toHaveLength(0)
    const other = { ...session, dirName: "claude-project" }
    expect(codexSidebarSessions([other], worker, false)).toEqual([other])
  })
})
