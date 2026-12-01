import { createInterface } from "node:readline"
import { codexParentId, extractCodexMetadataFromLines, scanCodexMetadata } from "../../shared/session/codex"
import { isRecord } from "../../shared/objects"
import { HEAD_BYTES, readHeadLines } from "./transcriptHead"
import { transcriptReadStream } from "./transcriptFile"
import type { SessionIdentity, SessionMeta, TranscriptHead } from "./types"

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

async function* transcriptLines(filePath: string): AsyncGenerator<string> {
  const input = transcriptReadStream(filePath)
  const lines = createInterface({ input, crlfDelay: Infinity })
  try {
    yield* lines
  } finally {
    lines.close()
    input.destroy()
  }
}

/** A rollout's last prompt and turn count settle at the end of the file. */
export async function readCodexSessionMeta(
  filePath: string,
  head: TranscriptHead,
): Promise<SessionMeta> {
  const { meta, lineCount } = head.isPartialRead
    ? await scanCodexMetadata(() => transcriptLines(filePath))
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
