export function nativePromptFraming(text: string) {
  if (/^\s*<codex_internal_context\b[^>]*source=["']goal["']/.test(text)) return { kind: "silent" as const }
  const context = /^\s*<codex_internal_context\b[^>]*source=["']([^"']+)["'][^>]*>([\s\S]*?)<\/codex_internal_context>\s*$/.exec(text)
  if (context) {
    const body = context[2].trim()
    const status = context[1] === "user_goal" && /^User set goal status:\s*["'](active|paused|complete|completed)["']\.?$/i.exec(body)
    if (status) return status[1].toLowerCase() === "paused"
      ? { kind: "system" as const, title: "Goal paused", body: "Automatic continuations paused. The current turn may finish." }
      : status[1].toLowerCase() === "active"
        ? { kind: "system" as const, title: "Goal resumed", body: "Automatic continuations enabled." }
        : { kind: "system" as const, title: "Goal completed", body: "The goal was marked complete." }
    return { kind: "system" as const, title: context[1] === "user_goal" ? "Goal updated" : "Session updated", body }
  }
  const relay = /^\s*<codex_delegation>/.test(text) && text.match(/<source_thread_id>([^<]+)<\/source_thread_id>[\s\S]*?<input>([\s\S]*)<\/input>/)
  return relay ? { kind: "agent" as const, sender: relay[1].trim(), body: relay[2].trim() } : null
}

/** Native Codex attachment framing is presentation metadata, not the message body. */
export function nativeAttachmentContent(text: string): { text: string; paths: string[] } {
  const framed = /^\s*# Files mentioned by the user:\s*([\s\S]*?)^## My request:\s*\r?\n([\s\S]*)$/m.exec(text)
  if (!framed) return { text, paths: [] }
  const paths = [...framed[1].matchAll(/^##\s+[^\r\n]+?:\s+((?:[a-z]:[\\/]|\/)[^\r\n]+)[\r\n]+\s*Image attachment:\s*true\s*$/gim)].map(match => match[1].trim())
  return paths.length ? { text: framed[2].trim(), paths: [...new Set(paths)] } : { text, paths: [] }
}

export function nativeReplyText(text: string): string {
  const match = /^\s*<send_user_message_question_reply>([\s\S]*?)<\/send_user_message_question_reply>\s*$/.exec(text)
  if (!match) return text
  try {
    const replies = JSON.parse(match[1])
    if (!Array.isArray(replies) || !replies.every(reply => typeof reply.answer === "string")) return text
    return replies.map(reply => reply.question ? `**${reply.question}**\n\n${reply.answer}` : reply.answer).join("\n\n")
  } catch { return text }
}

export function nativeAttachmentUrl(path: string): string { return `/api/codex-attachment?path=${encodeURIComponent(path)}` }
