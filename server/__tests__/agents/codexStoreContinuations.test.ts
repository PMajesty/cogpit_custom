// @vitest-environment node
import { mkdtemp, mkdir, writeFile, utimes, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it } from "vitest"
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
