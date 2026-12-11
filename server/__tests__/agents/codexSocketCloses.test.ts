// @vitest-environment node
import { mkdtemp, readFile, rm, unlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it, vi } from "vitest"
import { observeCodexSocketCloses } from "../../agents/codexSocketCloses"

const dirs: string[] = []
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))) })

it("requires the account's own opt-in and preserves the existing stderr filter", async () => {
  const dir = await mkdtemp(join(tmpdir(), "socket-close-"))
  dirs.push(dir)
  const env = { COGPIT_AGENT_WORKER: "1", COGPIT_WORKER_DATA_ROOT: dir, RUST_LOG: "warn" }
  expect(observeCodexSocketCloses(env)).toBeUndefined()
  expect(env.RUST_LOG).toBe("warn")
  await writeFile(join(dir, "websocket-closes.jsonl"), "")
  expect(observeCodexSocketCloses({ ...env, COGPIT_AGENT_WORKER: "" })).toBeUndefined()
  expect(observeCodexSocketCloses(env)).toBeTypeOf("function")
  expect(env.RUST_LOG).toBe("warn,tungstenite::protocol=debug")
})

it("records fragmented native notices without copying peer text or unrelated logs", async () => {
  const dir = await mkdtemp(join(tmpdir(), "socket-close-"))
  dirs.push(dir)
  const file = join(dir, "websocket-closes.jsonl")
  await writeFile(file, "")
  const capture = observeCodexSocketCloses({ COGPIT_AGENT_WORKER: "1", COGPIT_WORKER_DATA_ROOT: dir })!
  const prefix = "2026-12-07T08:55:23.272592Z \x1b[34mDEBUG\x1b[0m \x1b[2mtungstenite::protocol\x1b[0m\x1b[2m:\x1b[0m Received close frame: "
  const close = prefix + 'Some(CloseFrame { code: Error, reason: Utf8Bytes(b"keepalive ping timeout: private") })\r\n'
  capture("an unrelated provider error\n" + close.slice(0, 27))
  capture(close.slice(27) + prefix + 'Some(CloseFrame { code: Library(4200), reason: Utf8Bytes(b"private") })\n')
  capture(prefix + "None\n")
  await vi.waitFor(async () => {
    const data = await readFile(file, "utf8")
    const records = data.trim().split("\n").map(line => JSON.parse(line))
    expect(records.map(r => [r.code, r.reason])).toEqual([[1011, "keepalive_ping_timeout"], [4200, "other"], [null, "no_frame_status"]])
    expect(data).not.toContain("private")
  })
  await unlink(file)
  capture(close)
  await new Promise(resolve => setTimeout(resolve, 30))
  await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" })
})
