import { createReadStream } from "node:fs"
import { open, readFile, stat, unlink } from "node:fs/promises"
import { pipeline, type Readable } from "node:stream"
import { constants as bufferLimits } from "node:buffer"
import { randomUUID } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createZstdDecompress } from "node:zlib"

/**
 * Transcripts an agent has stopped writing may be stored zstd-compressed as
 * `<name>.jsonl.zst`. Every reader goes through this module so a compressed
 * transcript reads exactly like a plain one: offsets, sizes and lines all refer
 * to the decompressed bytes.
 */

const COMPRESSED_SUFFIX = ".zst"


export function isCompressedTranscript(filePath: string): boolean {
  return filePath.endsWith(COMPRESSED_SUFFIX)
}

/** The name a transcript has uncompressed, so both forms share one address. */
export function uncompressedTranscriptName(fileName: string): string {
  return isCompressedTranscript(fileName) ? fileName.slice(0, -COMPRESSED_SUFFIX.length) : fileName
}

/**
 * Whether a directory entry is a transcript, given its siblings:
 * mid-compression both forms exist, and the plain one is current.
 */
export function isListableTranscript(name: string, siblings: ReadonlySet<string>): boolean {
  const plainName = uncompressedTranscriptName(name)
  if (!plainName.endsWith(".jsonl")) return false
  return plainName === name || !siblings.has(plainName)
}


/** The subset of a `FileHandle` transcript readers use. */
export interface TranscriptHandle {
  read(buffer: Buffer, offset: number, length: number, position: number): Promise<{ bytesRead: number }>
  stat(): Promise<{ size: number; mtimeMs: number }>
  close(): Promise<void>
}

interface ArchiveEntry {
  ready: Promise<{ file: import("node:fs/promises").FileHandle; size: number }>
  users: number
}
const archiveFiles = new Map<string, ArchiveEntry>()
const archiveSizes = new Map<string, number>()

async function expandArchive(filePath: string) {
  const temporary = join(tmpdir(), `cogpit-history-${randomUUID()}.tmp`)
  const file = await open(temporary, "wx+", 0o600)
  try {
    // Keep only the open handle. The OS reclaims the file even after a crash.
    await unlink(temporary)
    await file.writeFile(transcriptReadStream(filePath))
    return { file, size: (await file.stat()).size }
  } catch (error) {
    await file.close()
    await unlink(temporary).catch(() => {})
    throw error
  }
}

function trimArchiveCache() {
  for (const [key, entry] of archiveFiles) {
    if (archiveFiles.size <= 4) break
    if (entry.users) continue
    archiveFiles.delete(key)
    void entry.ready.then(({ file }) => file.close()).catch(() => {})
  }
}

function archiveKey(filePath: string, info: { size: number; mtimeMs: number; ctimeMs: number }) {
  return JSON.stringify([filePath, info.size, info.mtimeMs, info.ctimeMs])
}

export async function openTranscript(filePath: string): Promise<TranscriptHandle> {
  if (!isCompressedTranscript(filePath)) return open(filePath, "r")
  const info = await stat(filePath)
  const key = archiveKey(filePath, info)
  let entry = archiveFiles.get(key)
  if (!entry) {
    entry = { ready: expandArchive(filePath), users: 0 }
  }
  archiveFiles.delete(key)
  archiveFiles.set(key, entry)
  entry.users++
  trimArchiveCache()
  try {
    const { file, size } = await entry.ready
    archiveSizes.set(key, size)
    if (archiveSizes.size > 4096) archiveSizes.delete(archiveSizes.keys().next().value!)
    let closed = false
    return {
      read: (buffer, offset, length, position) => {
        if (closed) throw new Error("Transcript handle is closed")
        return file.read(buffer, offset, length, position)
      },
      stat: async () => ({ size, mtimeMs: info.mtimeMs }),
      close: async () => {
        if (closed) return
        closed = true
        entry.users--
        trimArchiveCache()
      },
    }
  } catch (error) {
    if (archiveFiles.get(key) === entry) archiveFiles.delete(key)
    throw error
  }
}

/** Up to `byteLimit` leading bytes, inflating no further than that. */
export async function readTranscriptStart(filePath: string, byteLimit: number): Promise<Buffer> {
  if (!isCompressedTranscript(filePath)) {
    const fh = await open(filePath, "r")
    try {
      const buf = Buffer.allocUnsafe(byteLimit)
      const { bytesRead } = await fh.read(buf, 0, byteLimit, 0)
      return buf.subarray(0, bytesRead)
    } finally {
      await fh.close()
    }
  }

  const output = transcriptReadStream(filePath)
  const chunks: Buffer[] = []
  let total = 0
  try {
    for await (const chunk of output) {
      chunks.push(chunk as Buffer)
      total += (chunk as Buffer).length
      if (total >= byteLimit) break
    }
  } finally {
    output.destroy()
  }
  return Buffer.concat(chunks).subarray(0, byteLimit)
}

/** Whole JSONL records in [start, end), measured in uncompressed bytes.
 * Skip a partial first record. Oversized records keep only their header so
 * callers can still recognise a boundary without buffering large tool output. */
export async function scanTranscriptLines(
  file: string, start: number, end: number, limit: number,
  consume: (line: Buffer, oversized: boolean) => void,
): Promise<boolean> {
  if (end <= start) return true
  const compressed = isCompressedTranscript(file)
  const from = Math.max(0, start - 1)
  const stream = compressed ? transcriptReadStream(file)
    : createReadStream(file, { start: from, end: end - 1, highWaterMark: 256 * 1024 })
  let offset = compressed ? 0 : from
  let partial = start > 0
  let oversized = false
  let parts: Buffer[] = []
  let length = 0

  function finish() {
    if (!partial && parts.length) consume(parts.length === 1 ? parts[0] : Buffer.concat(parts), oversized)
    partial = oversized = false
    parts = []
    length = 0
  }
  for await (const raw of stream) {
    const bytes = raw as Buffer
    const chunk = bytes.subarray(Math.max(0, from - offset), Math.max(0, end - offset))
    offset += bytes.length
    let pos = 0
    while (pos < chunk.length) {
      const nl = chunk.indexOf(10, pos)
      const piece = chunk.subarray(pos, nl < 0 ? chunk.length : nl)
      if (!partial && !oversized && piece.length) {
        parts.push(piece)
        length += piece.length
        if (length > limit) {
          oversized = true
          parts = [parts[0].subarray(0, 2048)]
        }
      }
      if (nl < 0) break
      finish()
      pos = nl + 1
    }
    if (offset >= end) break
  }
  finish()
  return offset >= end || end === Infinity
}

/** The transcript's content as a stream, for readers that never hold it whole. */
export function transcriptReadStream(filePath: string): Readable {
  const source = createReadStream(filePath)
  if (!isCompressedTranscript(filePath)) return source
  return pipeline(source, createZstdDecompress({ chunkSize: 256 * 1024 }), () => {})
}

export async function readTranscriptBuffer(filePath: string): Promise<Buffer> {
  if (!isCompressedTranscript(filePath)) return readFile(filePath)
  const handle = await openTranscript(filePath)
  try {
    const { size } = await handle.stat()
    // Whole-buffer clients are text parsers. Large archives use streams or pages.
    if (size > bufferLimits.MAX_STRING_LENGTH) throw new RangeError("Transcript exceeds the whole-text limit")
    const data = Buffer.allocUnsafe(size)
    let offset = 0
    while (offset < size) {
      const { bytesRead } = await handle.read(data, offset, Math.min(size - offset, 1024 * 1024), offset)
      if (!bytesRead) throw new Error("Unexpected end of decompressed transcript")
      offset += bytesRead
    }
    return data
  } finally { await handle.close() }
}

export async function readTranscriptText(filePath: string): Promise<string> {
  return (await readTranscriptBuffer(filePath)).toString("utf-8")
}

export async function statTranscript(filePath: string): Promise<{ size: number; mtimeMs: number }> {
  const info = await stat(filePath)
  if (!isCompressedTranscript(filePath)) return info
  const size = archiveSizes.get(archiveKey(filePath, info))
  if (size !== undefined) return { size, mtimeMs: info.mtimeMs }
  const handle = await openTranscript(filePath)
  try { return await handle.stat() } finally { await handle.close() }
}
