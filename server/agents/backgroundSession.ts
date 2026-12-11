import { parseSession } from "../../shared/session/parser"
import { parseCodexIndexLines } from "../../shared/session/codex"
import { transcriptLines } from "./codexMetadata"
import { isCompressedTranscript, readTranscriptText } from "./transcriptFile"

export async function readBackgroundSession(path: string, size: number, kind?: string) {
  if (kind === "codex" && (size >= 16 * 1024 * 1024 || isCompressedTranscript(path))) {
    return parseCodexIndexLines(transcriptLines(path))
  }
  return parseSession(await readTranscriptText(path), { skipStats: true })
}
