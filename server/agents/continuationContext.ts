import { stat } from "node:fs/promises"
import { isRecord } from "../../shared/objects"
import { codexPromptText } from "../../shared/session/codex"
import { composerPromptText, splitConversationHistory } from "../../shared/session/composerContext"
import { isCompressedTranscript, scanTranscriptLines } from "./transcriptFile"
import { transcriptHistory } from "./transcriptHistory"

const SCAN_BYTES = 64 * 1024 * 1024
const MAX_RECORD = 2 * 1024 * 1024
const MAX_HISTORY = 128 * 1024

// UTF-8 bytes give a conservative bound for byte-based tokenizers. Leave room
// for the new prompt, provider instructions, tools and the first reply.
export function historyBudget(prompt: string, windowTokens = 128_000) {
  return Math.max(0, Math.min(MAX_HISTORY, Math.floor(windowTokens * .75) - Buffer.byteLength(prompt)))
}

function visibleText(content: unknown): string {
  if (typeof content === "string") return content.trim()
  if (!Array.isArray(content)) return ""
  return content.flatMap(block => isRecord(block) && (block.type === "text" || block.type === "output_text")
    && typeof block.text === "string" ? [block.text] : []).join("\n").trim()
}

function compactedText(payload: Record<string, unknown>) {
  const summary = visibleText(payload.message)
  if (summary || !Array.isArray(payload.replacement_history)) return summary
  return payload.replacement_history.flatMap(item => {
    if (!isRecord(item) || item.type !== "message") return []
    if (item.role === "assistant") return [visibleText(item.content)]
    const prompt = codexPromptText({ type: "response_item", payload: item })
    return prompt ? [composerPromptText(prompt)] : []
  }).filter(Boolean).join("\n")
}

function messageOf(row: Record<string, unknown>) {
  const { type, message, payload, data } = row
  if (type === "compacted" || (type === "system" && row.subtype === "compact_boundary") || type === "session.compaction_complete") {
    const text = isRecord(payload) ? compactedText(payload) : isRecord(data) ? visibleText(data.summary) : ""
    return { role: "Summary", text }
  }
  if (type === "user" && row.isCompactSummary && isRecord(message)) return { role: "Summary", text: visibleText(message.content) }
  if (row.isMeta || row.isSidechain) return
  if (isRecord(payload)) {
    const user = codexPromptText(row)
    if (user) return { role: "User", text: user }
    if (type === "response_item" && payload.type === "message" && payload.role === "assistant")
      return { role: "Assistant", text: visibleText(payload.content) }
    if (type === "event_msg" && payload.type === "agent_message")
      return { role: "Assistant", text: visibleText(payload.message) }
  }
  if ((type === "user" || type === "assistant") && isRecord(message) && type === message.role)
    return { role: type === "user" ? "User" : "Assistant", text: visibleText(message.content) }
  if ((type === "user.message" || type === "assistant.message") && isRecord(data))
    return { role: type === "user.message" ? "User" : "Assistant", text: visibleText(data.content) }
}

function utf8Suffix(text: string, limit: number) {
  const bytes = Buffer.from(text)
  let cut = Math.max(0, bytes.length - limit)
  while ((bytes[cut] & 0xc0) === 0x80) cut++
  return bytes.toString("utf8", cut)
}

/** A window of visible text, independent of the volume of tool output.
 * Newest segment first. Stream each segment forward so archives inflate once. */
export async function continuationContext(file: string, budget: number, mayRead: (id: string) => Promise<boolean>) {
  const { segments } = await transcriptHistory(file, mayRead, undefined, 8)
  const windows: string[] = []
  let scan = SCAN_BYTES
  for (const segment of segments) {
    const compressed = isCompressedTranscript(segment.file)
    const end = compressed ? segment.end ?? Infinity : Math.min(segment.end ?? Infinity, (await stat(segment.file)).size)
    const start = compressed ? 0 : Math.max(0, end - scan)
    let previous: { type: unknown; role: string; text: string } | undefined
    let boundary = false
    let text = ""
    function reset() {
      text = ""
      previous = undefined
      boundary = true
    }
    await scanTranscriptLines(segment.file, start, end, MAX_RECORD, (line, oversized) => {
      if (oversized) {
        if (/"type"\s*:\s*"(compacted|session.compaction_complete)"|"isCompactSummary"\s*:\s*true/.test(line.toString())) reset()
        return
      }
      // Avoid parsing bulk tool results or base64 into JS strings.
      if (line.length > 4096 && /"type"\s*:\s*"(function_call_output|custom_tool_call_output|tool.execution_complete|reasoning)"/.test(line.toString("utf8", 0, 256))) return
      let row: unknown
      try { row = JSON.parse(line.toString()) } catch { return }
      if (!isRecord(row)) return
      const part = messageOf(row)
      if (!part) return
      if (part.role === "Summary") reset()
      if (!part.text) return
      // Older Codex versions record the same message in both event streams.
      if (previous && previous.type !== row.type && previous.role === part.role && previous.text === part.text) {
        previous = undefined
        return
      }
      previous = { type: row.type, ...part }
      const user = part.role === "User"
      const inherited = user && splitConversationHistory(part.text).history
      if (inherited) {
        reset()
        text = inherited
      }
      const body = user ? composerPromptText(part.text) : part.text
      if (body) text += (text ? "\n\n" : "") + `${part.role}\n${body}`
      if (text.length > budget * 2) text = text.slice(-budget)
    })
    if (text) {
      const excerpt = utf8Suffix(text, budget)
      windows.push(excerpt)
      budget -= Buffer.byteLength(excerpt) + 2
    }
    if (!compressed) scan -= end - start
    if (boundary || start > 0 || scan <= 0 || budget <= 0) break
  }
  return windows.reverse().join("\n\n")
}
