import { parseThreadMessage } from "../../../shared/session/threadMessage"

export function nativePromptFraming(text: string) {
  if (/^\s*<codex_internal_context\b[^>]*source=["']goal["']/.test(text)) return { kind: "silent" as const }
  const context = /^\s*<codex_internal_context\b[^>]*source=["']([^"']+)["'][^>]*>([\s\S]*?)<\/codex_internal_context>\s*$/.exec(text)
  if (context) {
    const body = context[2].trim()
    const goal = context[1] === "user_goal"
    const event = { kind: "system" as const, goal }
    if (!goal) return { ...event, title: "Session updated", body }
    if (body === "User cleared the goal.") return { ...event, title: "Goal cleared", body }
    const status = /^User set goal status:\s*["'](active|paused|complete|completed)["']\.?$/i.exec(body)?.[1].toLowerCase()
    if (status === "paused") return { ...event, title: "Goal paused", body: "Automatic continuations paused. The current turn may finish." }
    if (status === "active") return { ...event, title: "Goal resumed", body: "Automatic continuations enabled." }
    if (status) return { ...event, title: "Goal completed", body: "The goal was marked complete." }
    return { ...event, title: "Goal updated", body }
  }
  return parseThreadMessage(text)
}

/** Compact session lists can receive a truncated copy of the native prompt. */
export function sessionMessagePreview(text: string | null | undefined, nameOf?: (id: string) => string | undefined) {
  if (!text) return ""
  const source = nativePromptFraming(text)
  if (source?.kind === "agent") {
    const name = nameOf?.(source.sender)
    return `${name ? "From " + name : "Agent message"} · ${source.body}`
  }
  if (source?.kind === "system") return source.title
  if (source?.kind === "silent") return ""
  if (text.trimStart().startsWith("<codex_delegation>")) return "Agent message"
  if (text.trimStart().startsWith("<codex_internal_context ")) return "Session updated"
  return text
}

/** A compact list can hold just the beginning of a prompt or an old fence-only name. */
export function titleCandidate(text: string | null | undefined): string {
  if (typeof text !== "string" || !text || /^\s*<codex_internal_context\b/.test(text)) return ""
  const opening = /^\s*(`{3,}|~{3,})([^\r\n]*)(?:\r?\n|$)/.exec(text)
  if (!opening || opening[2].includes(opening[1][0])) return text
  let code = ""
  let fence = opening[1]
  for (const raw of text.slice(opening[0].length).split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    if (fence) {
      if (line.length >= fence.length && line === fence[0].repeat(line.length)) fence = ""
      else if (!code) code = line
    } else {
      const next = /^(`{3,}|~{3,})/.exec(line)
      if (!next) return line
      fence = next[1]
    }
  }
  return code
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
