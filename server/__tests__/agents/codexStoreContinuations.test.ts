// @vitest-environment node
import { mkdtemp, mkdir, writeFile, utimes, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { createCodexStore } from "../../agents/codexStore"

it("resolves a thread to its latest continuation and keeps a distinct fork separate", async () => {
  const home = await mkdtemp(join(tmpdir(), "cogpit-continuation-"))
  const root = "00000000-0000-4000-8000-000000000001"
  const alias = "00000000-0000-4000-8000-000000000002"
  const fork = "00000000-0000-4000-8000-000000000003"
  try {
    const directory = join(home, "sessions", "2026", "12", "01")
    await mkdir(directory, { recursive: true })
    async function record(name: string, id: string, time: number) {
      const path = join(directory, name)
      await writeFile(path, JSON.stringify({ type: "session_meta", payload: { id, cwd: "/work" } }) + "\n")
      await utimes(path, time, time)
      return path
    }
    await record(`rollout-2026-12-01T10-00-00-${root}.jsonl`, root, 1)
    const current = await record(`rollout-2026-12-01T10-01-00-${root}_${alias}.jsonl`, root, 2)
    const branch = await record(`rollout-2026-12-01T10-02-00-${root}_${fork}.jsonl`, fork, 3)
    const store = createCodexStore(home)
    expect(await store.findSessionFile(root)).toBe(current)
    expect(await store.findSessionFile(alias)).toBe(current)
    expect(await store.findSessionFile(fork)).toBe(branch)
  } finally { await rm(home, { recursive: true, force: true }) }
})

it("resolves a chat address from its own complete header and falls back for inherited or partial headers", async () => {
  const home = await mkdtemp(join(tmpdir(), "cogpit-address-"))
  try {
    const directory = join(home, "sessions")
    await mkdir(directory)
    const file = join(directory, "rollout.jsonl")
    const store = createCodexStore(home)
    const full = vi.spyOn(store, "readSessionMeta")
    const meta = { type: "session_meta", payload: { cwd: "/own" }, ordinal: 0 }
    const expected = { dirName: store.descriptor.dirName.encode("/own"), fileName: "rollout.jsonl" }
    await writeFile(file, JSON.stringify(meta) + "\n" + " ".repeat(100_000))
    expect(await store.sessionAddress(file)).toEqual(expected)
    expect(full).not.toHaveBeenCalled()

    const inherited = { ...meta, ordinal: 1, payload: { cwd: "/copied", subagent_history_start_ordinal: 3 } }
    const own = { type: "turn_context", ordinal: 3, payload: { cwd: "/own" } }
    await writeFile(file, [inherited, own].map(record => JSON.stringify(record)).join("\n"))
    expect(await store.sessionAddress(file)).toEqual(expected)
    expect(full).toHaveBeenCalledTimes(1)

    const invalid = JSON.stringify({ ...meta, payload: { cwd: "/wrong" } }) + " ".repeat(33_000) + "invalid"
    await writeFile(file, invalid + "\n" + JSON.stringify(meta))
    expect(await store.sessionAddress(file)).toEqual(expected)
    expect(full).toHaveBeenCalledTimes(2)
  } finally { await rm(home, { recursive: true, force: true }) }
})
