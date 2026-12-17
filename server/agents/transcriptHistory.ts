import { resolve } from "node:path"
import { isRecord } from "../../shared/objects"
import { descriptorFor } from "../../shared/session/agent-descriptors"
import { instanceSessionId } from "../../shared/session/instances"
import { storeForPath } from "./index"
import { readTranscriptStart, uncompressedTranscriptName } from "./transcriptFile"

const READ_LIMIT = 32 * 1024 * 1024

// A paginated rollout inherits only the prefix identified by its native history_base.
export async function transcriptHistory(file: string, mayRead?: (id: string) => Promise<boolean>, store = storeForPath(file), maxSegments = Infinity) {
  const segments: { file: string; end?: number }[] = [{ file }]
  if (store?.kind !== "codex" || !store.listThreadRollouts) return { segments, incomplete: false }
  let candidates: string[] | undefined
  const seen = new Set([resolve(file)])
  for (;;) {
    let limit = 64 * 1024
    let bytes = await readTranscriptStart(file, limit)
    while (bytes.length === limit && bytes.indexOf(10) < 0 && limit < READ_LIMIT) {
      limit *= 4
      bytes = await readTranscriptStart(file, Math.min(limit, READ_LIMIT))
    }
    const newline = bytes.indexOf(10)
    let header: unknown
    try { header = JSON.parse(bytes.subarray(0, newline < 0 ? bytes.length : newline).toString()) }
    catch { return { segments, incomplete: bytes.length === READ_LIMIT && newline < 0 } }
    if (!isRecord(header) || header.type !== "session_meta" || !isRecord(header.payload)) break
    const base = header.payload.history_base
    if (!base) break
    if (!isRecord(base) || typeof header.payload.id !== "string" || typeof base.thread_id !== "string"
      || typeof base.end_byte_offset !== "number" || !Number.isSafeInteger(base.end_byte_offset) || base.end_byte_offset < 0)
      return { segments, incomplete: true }
    if (!base.end_byte_offset) break
    if (segments.length >= maxSegments) return { segments, incomplete: true }
    if (mayRead && !await mayRead(instanceSessionId(store.instanceId ?? "default", base.thread_id))) return { segments, incomplete: true }
    candidates ??= await store.listThreadRollouts(header.payload.id)
    const codec = descriptorFor("codex").sessionFile
    const parents = candidates.filter(path => codec.sessionId(uncompressedTranscriptName(path)) === base.thread_id && !seen.has(resolve(path)))
    if (parents.length !== 1) return { segments, incomplete: true }
    file = parents[0]
    seen.add(resolve(file))
    segments.push({ file, end: base.end_byte_offset })
  }
  return { segments, incomplete: false }
}
