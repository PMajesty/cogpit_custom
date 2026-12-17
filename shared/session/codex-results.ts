// SHARED SESSION CORE: edit shared/session only; cogpit-memory copies are generated.
/**
 * Result projection for Codex records: a tool call's output, kept in its
 * envelope so the exit status and images the parser reads from it survive,
 * and the output copies of `exec_command_end` events no reader parses.
 */
import { parseCustomToolOutput, parseToolEnvelope, toolImageDataUrl } from "./codex-tool-normalization"
import { isPlainObject, visitField, visitJoinedText, type ResultVisitor } from "./resultProjection"

const OUTPUT_ITEMS = new Set(["function_call_output", "custom_tool_call_output"])
const EXEC_OUTPUT_KEYS = ["aggregated_output", "formatted_output", "stdout", "stderr"]

/** What the parser reads from an output besides its text; a projection must not change it. */
function semantics(output: unknown): string {
  const parsed = parseCustomToolOutput(output)
  return JSON.stringify([parsed.isError, parsed.images?.length ?? 0])
}

function visitImage(block: Record<string, unknown>, visit: ResultVisitor): Record<string, unknown> {
  const source = isPlainObject(block.source) ? { ...block.source } : null
  if (source) return visitField(source, "data", visit, "image") ? { ...block, source } : block
  if (block.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string" && block.mimeType.startsWith("image/")) {
    const next = visit(block.data, "image")
    return next === block.data ? block : { ...block, data: next }
  }
  const nested = isPlainObject(block.image_url) ? block.image_url : null
  const image = toolImageDataUrl(nested ? nested.url : block.image_url)
  if (!image) return block
  const next = visit(image.data, "image")
  return next === image.data ? block : { ...block, image_url: nested ? { ...nested, url: image.prefix + next } : image.prefix + next }
}

/** A block array as the parser reads it: its text parts joined without a separator into one body, its images one by one. */
function projectBlocks(blocks: readonly unknown[], visit: ResultVisitor): unknown[] {
  const joined = visitJoinedText(blocks, (block) => isPlainObject(block) && typeof block.text === "string" ? block.text : undefined, "", (block, text) => ({ ...(block as object), text }), visit) ?? blocks
  let changed = joined !== blocks
  const next = joined.map((block) => {
    if (!isPlainObject(block) || typeof block.text === "string") return block
    const projected = visitImage(block, visit)
    if (projected !== block) changed = true
    return projected
  })
  return changed ? next : blocks as unknown[]
}

/** An output value with its bodies elided: a block array, a JSON envelope around text or blocks, or plain text. */
function projectValue(output: unknown, visit: ResultVisitor): unknown {
  if (Array.isArray(output)) return projectBlocks(output, visit)
  if (isPlainObject(output)) {
    const key = output.output != null ? "output" : "content"
    const inner = output[key]
    if (!Array.isArray(inner)) return output
    const next = projectBlocks(inner, visit)
    return next === inner ? output : { ...output, [key]: next }
  }
  if (typeof output !== "string") return output
  const envelope = parseToolEnvelope(output)
  if (envelope && ("output" in envelope || "content" in envelope)) {
    const key = envelope.output !== undefined && envelope.output !== null ? "output" : "content"
    const inner = envelope[key]
    const projected = typeof inner === "string" ? visit(inner, "text") : Array.isArray(inner) ? projectValue(inner, visit) : inner
    return projected === inner ? output : JSON.stringify({ ...envelope, [key]: projected })
  }
  return visit(output, "text")
}

/**
 * Projects a tool output whatever its shape, then keeps the projection only
 * when the parser reads the same failure and images from it as from the
 * native output; otherwise the output travels whole.
 */
function projectOutput(payload: Record<string, unknown>, visit: ResultVisitor): boolean {
  const output = payload.output
  const next = projectValue(output, visit)
  if (next === output || semantics(next) !== semantics(output)) return false
  payload.output = next
  return true
}

export function projectCodexResults(record: Record<string, unknown>, visit: ResultVisitor): boolean {
  const payload = isPlainObject(record.payload) ? record.payload : null
  if (!payload) return false
  // A page needs the window boundary, never the duplicate model history.
  if (record.type === "compacted" || record.type === "world_state") {
    record.payload = {}
    return true
  }
  if (record.type === "response_item" && payload.type === "reasoning" && "encrypted_content" in payload) {
    delete payload.encrypted_content
    return true
  }
  if (record.type === "event_msg" && payload.type === "user_message" && Array.isArray(payload.images)) {
    let changed = false
    payload.images = payload.images.map(url => {
      const image = toolImageDataUrl(url)
      if (!image) return url
      const next = visit(image.data, "image")
      if (next !== image.data) changed = true
      return image.prefix + next
    })
    return changed
  }
  if (record.type === "response_item" && payload.role === "user" && Array.isArray(payload.content)) {
    let changed = false
    payload.content = payload.content.map(block => {
      if (!isPlainObject(block) || block.type !== "input_image") return block
      const next = visitImage(block, visit)
      if (block !== next) changed = true
      return next
    })
    return changed
  }
  if (record.type === "event_msg" && payload.type === "mcp_tool_call_end" && isPlainObject(payload.result) && isPlainObject(payload.result.Ok)) {
    const ok = payload.result.Ok
    const next = projectValue(ok, visit)
    if (next === ok || semantics(next) !== semantics(ok)) return false
    payload.result.Ok = next
    return true
  }
  if (record.type === "response_item" && OUTPUT_ITEMS.has(String(payload.type))) return projectOutput(payload, visit)
  if (record.type === "event_msg" && payload.type === "exec_command_end") {
    let changed = false
    for (const key of EXEC_OUTPUT_KEYS) changed = visitField(payload, key, visit) || changed
    return changed
  }
  return false
}
