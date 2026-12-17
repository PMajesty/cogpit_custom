// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { zstdCompressSync } from "node:zlib"
import {
  openTranscript,
  scanTranscriptLines,
  readTranscriptStart,
  readTranscriptText,
  statTranscript,
  transcriptReadStream,
  uncompressedTranscriptName,
} from "../../agents/transcriptFile"
import { readHeadLines, readTranscriptHead } from "../../agents/transcriptHead"
import { readCodexSessionMeta } from "../../agents/codexMetadata"

const LINES = Array.from({ length: 2000 }, (_, index) => JSON.stringify({ index, text: `line ${index} ${"x".repeat(40)}` }))
const CONTENT = `${LINES.join("\n")}\n`

let dir: string
let plain: string
let compressed: string

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "cogpit-transcript-file-"))
  plain = join(dir, "rollout.jsonl")
  compressed = join(dir, "archived.jsonl.zst")
  await writeFile(plain, CONTENT)
  await writeFile(compressed, zstdCompressSync(Buffer.from(CONTENT)))
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe("transcript files", () => {
  it("obeys prefix offsets, partial lines and per-record limits in both storage formats", async () => {
    const start = LINES[0].length + 1
    const end = LINES.slice(0, 10).join("\n").length + 1
    for (const file of [plain, compressed]) {
      const records: string[] = []
      const scan = (from: number) => scanTranscriptLines(file, from, end, 256, line => records.push(line.toString()))
      expect(await scan(start)).toBe(true)
      expect(records.splice(0)).toEqual(LINES.slice(1, 10))
      expect(await scan(start + 1)).toBe(true)
      expect(records.splice(0)).toEqual(LINES.slice(2, 10))
      const sizes: boolean[] = []
      await scanTranscriptLines(file, start, end, 8, (_, oversized) => sizes.push(oversized))
      expect(sizes).toEqual(Array(9).fill(true))
    }
  })

  it("names a compressed transcript by its plain name", () => {
    expect(uncompressedTranscriptName("a/rollout-x.jsonl.zst")).toBe("a/rollout-x.jsonl")
    expect(uncompressedTranscriptName("a/rollout-x.jsonl")).toBe("a/rollout-x.jsonl")
  })

  it.each([["plain", () => plain], ["compressed", () => compressed]])("reads a %s transcript as its decompressed bytes", async (_label, path) => {
    const filePath = path()
    expect(await readTranscriptText(filePath)).toBe(CONTENT)
    expect((await statTranscript(filePath)).size).toBe(Buffer.byteLength(CONTENT))
    expect((await readTranscriptStart(filePath, 100)).toString()).toBe(CONTENT.slice(0, 100))
    const head = CONTENT.slice(0, 200)
    expect(await readHeadLines(filePath, 200)).toEqual(head.slice(0, head.lastIndexOf("\n")).split("\n"))

    const handle = await openTranscript(filePath)
    try {
      const buffer = Buffer.alloc(50)
      const position = CONTENT.length - 30
      const { bytesRead } = await handle.read(buffer, 0, 50, position)
      expect(buffer.subarray(0, bytesRead).toString()).toBe(CONTENT.slice(position))
      expect((await handle.stat()).size).toBe(Buffer.byteLength(CONTENT))
    } finally {
      await handle.close()
    }

    const streamed: string[] = []
    for await (const line of createInterface({ input: transcriptReadStream(filePath).setEncoding("utf8") })) streamed.push(line)
    expect(streamed).toEqual(LINES)
  })

  it("reads a compressed transcript's head whole", async () => {
    await expect(readTranscriptHead(compressed)).resolves.toEqual({
      lines: LINES,
      isPartialRead: false,
      size: Buffer.byteLength(CONTENT),
    })
  })

  it.each([true, false])("preserves Codex metadata when streaming a child rollout whose boundary is reached: %s", async (reached) => {
    const filePath = join(dir, "large-child.jsonl")
    const record = (ordinal: number, type: string, payload: object) => JSON.stringify({ ordinal, type, payload })
    const lines = [
      record(0, "session_meta", { id: "child", cwd: "/project", subagent_history_start_ordinal: 4 }),
      record(1, "event_msg", { type: "user_message", message: "Parent prompt" }),
      record(2, "response_item", { type: "function_call_output", output: "x".repeat(75_000) }),
      ...(reached ? [record(4, "event_msg", { type: "user_message", message: "Child prompt" })] : []),
    ]
    await writeFile(filePath, lines.join("\n") + "\n")
    const head = await readTranscriptHead(filePath)
    expect(head.isPartialRead).toBe(true)
    const whole = await readCodexSessionMeta(filePath, { ...head, lines, isPartialRead: false })
    expect(await readCodexSessionMeta(filePath, head)).toEqual(whole)
    expect(whole).toMatchObject({
      lineCount: lines.length,
      firstUserMessage: reached ? "Child prompt" : "Parent prompt",
      lastUserMessage: reached ? "Child prompt" : "Parent prompt",
      turnCount: 1,
    })
  })

  it("rejects cleanly when a compressed transcript is gone", async () => {
    const missing = join(dir, "decompressed-on-resume.jsonl.zst")
    await expect(readTranscriptStart(missing, 100)).rejects.toMatchObject({ code: "ENOENT" })
    await expect(readHeadLines(missing, 100)).rejects.toMatchObject({ code: "ENOENT" })
    await expect((async () => {
      for await (const _chunk of transcriptReadStream(missing)) void _chunk
    })()).rejects.toMatchObject({ code: "ENOENT" })
  })
})

it("pages a large archive across concurrent readers, eviction and replacement", async () => {
  const root = await mkdtemp(join(tmpdir(), "cogpit-archive-range-"))
  try {
    const path = join(root, "history.jsonl.zst")
    const content = Buffer.from('{"id":1}\n'.repeat(160000) + "last\n")
    await writeFile(path, zstdCompressSync(content))
    const [a, b, head] = await Promise.all([openTranscript(path), openTranscript(path), readTranscriptHead(path)])
    try {
      expect(head.isPartialRead).toBe(true)
      expect(head.size).toBe(content.length)
      for (let n = 0; n < 6; n++) {
        const other = join(root, n + ".zst")
        await writeFile(other, zstdCompressSync(Buffer.from("other")))
        await (await openTranscript(other)).close()
      }
      await a.close()
      await writeFile(path, zstdCompressSync(Buffer.from("new version")))
      expect(await readTranscriptText(path)).toBe("new version")
      const buffer = Buffer.alloc(5)
      expect((await b.read(buffer, 0, 5, content.length - 5)).bytesRead).toBe(5)
      expect(buffer.toString()).toBe("last\n")
    } finally { await a.close(); await b.close() }
  } finally { await rm(root, { recursive: true, force: true }) }
})
