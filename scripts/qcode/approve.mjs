import { readFileSync } from "node:fs"
import { createConnection } from "node:net"

// The app exposes a read-only grant for exactly one live turn. Any mismatch,
// timeout, missing hook or new kind of request falls back to the normal prompt.
async function grant(request) {
  const prefix = process.env.COGPIT_QCODE_GRANTS
  const turn = request.turn_id
  if (request.hook_event_name !== "PermissionRequest" || !prefix || !/^[\da-f-]{36}$/i.test(turn)) return
  const socket = createConnection(prefix + turn)
  socket.setTimeout(800, () => socket.destroy())
  let data = ""
  for await (const chunk of socket) data += chunk
  const { thread, level } = JSON.parse(data)
  if (!thread || thread !== request.session_id) return
  const name = request.tool_name
  if (level === "full") return /^(Bash|apply_patch|mcp__quiet_(?:computer|web|browser)__\w+)$/.test(name)
  if (level !== "web") return
  const args = request.tool_input ?? {}
  if (name === "mcp__quiet_web__browser_snapshot") return !Object.hasOwn(args,"filename")
  if (name !== "mcp__quiet_web__browser_navigate" || typeof args.url !== "string") return
  return args.url === "about:blank" || /^https?:\/\//i.test(args.url)
}

try {
  const allowed = await grant(JSON.parse(readFileSync(0,"utf8")))
  console.log(JSON.stringify(allowed ? {hookSpecificOutput:{hookEventName:"PermissionRequest",decision:{behavior:"allow"}}} : {}))
} catch {
  console.log("{}")
}
