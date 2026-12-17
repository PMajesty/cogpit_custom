const decode = (value: string) => value.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&")
const encode = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

/** The Codex desktop envelope survives both a new turn and a mid-turn steer. */
export function formatThreadMessage(source: string, input: string): string {
  return `<codex_delegation>\n<source_thread_id>${encode(source)}</source_thread_id>\n<input>${encode(input)}</input>\n</codex_delegation>`
}

export function parseThreadMessage(text: string) {
  const match = /^<codex_delegation>\s*<source_thread_id>([^<]+)<\/source_thread_id>\s*(?:<source_orbit_id>[^<]*<\/source_orbit_id>\s*)?<input>([\s\S]*?)<\/input>\s*<\/codex_delegation>$/.exec(text.trim())
  if (!match) return null
  return { kind: "agent" as const, sender: decode(match[1].trim()), body: decode(match[2].trim()) }
}

export function isThreadMessage(name: string): boolean {
  return ["send_message_to_thread", "codex_app.send_message_to_thread", "mcp__codex_app__send_message_to_thread", "mcp__cogpit_threads__send_message_to_thread"].includes(name)
}
