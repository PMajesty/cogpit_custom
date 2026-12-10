import { createHash } from "node:crypto"
import { open } from "node:fs/promises"
import { createInterface } from "node:readline"
import { codexParentId, createCodexMetadataScan, extractCodexMetadataFromLines, scanCodexMetadata } from "../../shared/session/codex"
import { isRecord } from "../../shared/objects"
import { HEAD_BYTES, readHeadLines } from "./transcriptHead"
import { isCompressedTranscript, readTranscriptStart, transcriptReadStream } from "./transcriptFile"
import type { SessionIdentity, SessionMeta, TranscriptHead } from "./types"

/** A normal rollout's first session_meta fixes its cwd, including when the file later grows by gigabytes. */
export async function readCodexHeaderCwd(filePath: string): Promise<string | null> {
  const bytes = await readTranscriptStart(filePath, HEAD_BYTES)
  const newline = bytes.indexOf(10)
  if (newline < 0 && bytes.length === HEAD_BYTES) return null
  const first = (newline < 0 ? bytes : bytes.subarray(0, newline)).toString("utf8")
  let record: unknown
  try { record = JSON.parse(first) } catch { return null }
  if (!isRecord(record) || record.type !== "session_meta" || !isRecord(record.payload)) return null
  const { cwd, subagent_history_start_ordinal: boundary } = record.payload
  // With copied history, a positive ordinal below the boundary may belong to the parent.
  if (typeof boundary === "number" && typeof record.ordinal === "number" && record.ordinal > 0 && record.ordinal < boundary) return null
  return typeof cwd === "string" && cwd ? cwd : null
}

/**
 * Read only the small header needed to place a Codex rollout in the session
 * inventory. Rich metadata is loaded after routes select the rows they return.
 */
export async function readCodexSessionIdentity(filePath: string): Promise<SessionIdentity | null> {
  let sessionId = ""
  let cwd = ""
  let gitBranch = ""
  let isSubagent = false
  let parentSessionId: string | null = null
  let sawSessionMeta = false

  for (const line of await readHeadLines(filePath, HEAD_BYTES)) {
    let record: unknown
    try {
      record = JSON.parse(line)
    } catch {
      continue
    }
    if (!isRecord(record) || !isRecord(record.payload)) continue

    if (record.type === "session_meta") {
      sawSessionMeta = true
      const payload = record.payload
      if (!sessionId && typeof payload.id === "string") sessionId = payload.id
      if (!cwd && typeof payload.cwd === "string") cwd = payload.cwd
      parentSessionId ||= codexParentId(payload)
      const source = isRecord(payload.source) ? payload.source : null
      if (source && isRecord(source.subagent)) isSubagent = true
      const git = isRecord(payload.git) ? payload.git : null
      if (!gitBranch && git && typeof git.branch === "string") gitBranch = git.branch
    } else if (record.type === "turn_context") {
      if (!cwd && typeof record.payload.cwd === "string") cwd = record.payload.cwd
    }
  }

  if (!sawSessionMeta || !cwd) return null
  return { sessionId, cwd, gitBranch, isSubagent, parentSessionId }
}

export async function* transcriptLines(filePath: string): AsyncGenerator<string> {
  const input = transcriptReadStream(filePath)
  const lines = createInterface({ input, crlfDelay: Infinity })
  try {
    yield* lines
  } finally {
    lines.close()
    input.destroy()
  }
}

const scans = new Map<string, { bytes: number; digest: string; scanner: ReturnType<typeof createCodexMetadataScan> }>()

async function scanLargeRollout(filePath: string) {
  if (isCompressedTranscript(filePath)) return scanCodexMetadata(() => transcriptLines(filePath))
  const file = await open(filePath, "r")
  try {
    const { size } = await file.stat()
    const previous = scans.get(filePath)
    // Only one reader may advance a given accumulator.
    scans.delete(filePath)
    let hash = createHash("sha256")
    let scanner = createCodexMetadataScan()
    let start = 0
    const range = (from: number, end: number) => file.createReadStream({
      start: from, end: end - 1, autoClose: false, highWaterMark: 512 * 1024,
    })
    if (previous && previous.bytes <= size) {
      // Verify all prior bytes, including edits in the middle and same-size replacements.
      for await (const chunk of range(0, previous.bytes)) hash.update(chunk)
      if (hash.copy().digest("hex") === previous.digest) {
        scanner = previous.scanner
        start = previous.bytes
      } else hash = createHash("sha256")
    }
    let bytes = start
    let terminated = start > 0
    let firstPass = true
    async function* lines() {
      if (start >= size) return
      const input = range(start, size)
      if (firstPass) {
        firstPass = false
        input.on("data", (chunk: Buffer | string) => {
          hash.update(chunk)
          bytes += chunk.length
          terminated = chunk[chunk.length - 1] === 10
        })
      }
      yield* createInterface({ input, crlfDelay: Infinity })
    }
    const result = await scanner.scan(lines)
    if (bytes === size && terminated && scanner.canResume()) {
      scans.set(filePath, { bytes, digest: hash.digest("hex"), scanner })
      if (scans.size > 8) scans.delete(scans.keys().next().value!)
    }
    return result
  } finally { await file.close() }
}

/** A rollout's last prompt and turn count settle at the end of the file. */
export async function readCodexSessionMeta(
  filePath: string,
  head: TranscriptHead,
): Promise<SessionMeta> {
  const { meta, lineCount } = head.isPartialRead
    ? await scanLargeRollout(filePath)
    : { meta: extractCodexMetadataFromLines(head.lines), lineCount: head.lines.length }
  return {
    ...meta,
    aiTitle: "",
    customTitle: "",
    lineCount,
    teamName: "",
    agentName: "",
  }
}
