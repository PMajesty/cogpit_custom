import { constants, lstatSync } from "node:fs"
import { open } from "node:fs/promises"
import { join } from "node:path"
import { stripVTControlCharacters } from "node:util"

const codes: Record<string, number> = {
  Normal: 1000, Away: 1001, Protocol: 1002, Unsupported: 1003, Status: 1005,
  Abnormal: 1006, Invalid: 1007, Policy: 1008, Size: 1009, Extension: 1010,
  Error: 1011, Restart: 1012, Again: 1013, Tls: 1015,
}

function reasonCategory(reason: string): string {
  if (!reason) return "empty"
  if (/keep.?alive[ _-]+ping[ _-]+timeout/i.test(reason)) return "keepalive_ping_timeout"
  if (/ping|pong|keep.?alive/i.test(reason)) return "heartbeat"
  if (/idle|inactiv/i.test(reason)) return "idle"
  if (/lifetime|connection.limit|maximum.duration/i.test(reason)) return "connection_limit"
  if (/drain|rotat|restart|shutdown/i.test(reason)) return "service_rotation"
  if (/too.large|message.size|payload.size/i.test(reason)) return "message_size"
  if (/timeout|timed.out/i.test(reason)) return "timeout"
  return "other"
}

/** Precreating this account's file opts its next native process into close-frame diagnostics. */
export function observeCodexSocketCloses(env: NodeJS.ProcessEnv): ((chunk: string) => void) | undefined {
  if (env.COGPIT_AGENT_WORKER !== "1" || !env.COGPIT_WORKER_DATA_ROOT) return
  const file = join(env.COGPIT_WORKER_DATA_ROOT, "websocket-closes.jsonl")
  let marker
  try {
    marker = lstatSync(file, { throwIfNoEntry: false })
    if (!marker?.isFile()) return
  } catch {
    return
  }
  const { dev, ino } = marker
  env.RUST_LOG = (env.RUST_LOG || "error") + ",tungstenite::protocol=debug"
  let tail = ""
  let writes = Promise.resolve()
  return (chunk) => {
    const lines = (tail + chunk).split("\n")
    tail = (lines.pop() ?? "").slice(-1024)
    for (const line of lines) {
      if (!line.includes("Received close frame:")) continue
      const event = stripVTControlCharacters(line).match(/\bDEBUG tungstenite::protocol: Received close frame: (?:None|Some\(CloseFrame \{ code: (\w+)(?:\((\d+)\))?, reason: Utf8Bytes\(b"(.*)"\) \}\))\s*$/)
      if (!event) continue
      const record = JSON.stringify({
        time: new Date().toISOString(), workerPid: process.pid,
        code: event[2] ? Number(event[2]) : codes[event[1]] ?? null,
        reason: event[1] ? reasonCategory(event[3]) : "no_frame_status",
      }) + "\n"
      writes = writes.then(async () => {
        const handle = await open(file, constants.O_WRONLY | constants.O_APPEND)
        try {
          const stat = await handle.stat()
          if (!stat.isFile() || stat.dev !== dev || stat.ino !== ino) return
          if (stat.size > 256 * 1024) await handle.truncate(0)
          await handle.writeFile(record)
        } finally {
          await handle.close()
        }
      }).catch(() => {})
    }
  }
}
