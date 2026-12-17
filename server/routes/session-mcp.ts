import { createHash, randomUUID } from "node:crypto"
import { authorizeSession, mayActHostWide, visibilityFor } from "../edition"
import { formatThreadMessage, threadMessageAgent, threadMessageTool } from "../agents/threadMessages"
import { localHost } from "../sessionHosts"
import { resolveSessionAgent } from "../agents/runtimes"
import { commandScope } from "../lib/durableSend"
import { runSessionCli } from "../sessionCli/commands"
import { sendJson, withJsonBody, type UseFn } from "../http"

const tools = {
  session_new: { command: "new", description: "Create a session with durable creation deduplication." },
  session_send: { command: "send", description: "Queue, steer or restart a session with a durable receipt." },
  session_status: { command: "status", description: "Read session activity and pending requests." },
  session_result: { command: "result", description: "Read a session’s final result." },
  session_answer: { command: "answer", description: "Answer a pending request." },
  session_tasks: { command: "tasks", description: "Read and acknowledge durable delegated results." },
  session_receipt: { command: "receipt", description: "Read a durable delivery receipt." },
  session_approve: { command: "approve", description: "Approve a pending native permission or plan." },
  session_deny: { command: "deny", description: "Deny a pending native permission or plan." },
  session_interrupt: { command: "interrupt", description: "Interrupt a running turn." },
  session_stop: { command: "stop", description: "Stop sessions." },
  session_children: { command: "children", description: "List child sessions." },
  session_chat: { command: "chat", description: "Post, fetch, list members or change listening in your crew's shared chat." },
  conversation_transition: { command: "transition", description: "Resume a compatible native session or create a bounded context handoff." },
} as const

const threadId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
const readCommands = new Set(["status", "result", "receipt", "children"])
export function registerSessionMcpRoutes(use: UseFn): void {
  use("/api/session-mcp", (req, res) => {
    if (req.method !== "POST") { res.setHeader("Allow", "POST"); sendJson(res, 405, { error: "Use POST for this stateless MCP endpoint" }); return }
    withJsonBody<{ jsonrpc?: string; id?: string | number; method?: string; params?: Record<string, unknown> }>(req, res, async (body) => {
      const reply = (result: unknown) => sendJson(res, 200, { jsonrpc: "2.0", id: body.id ?? null, result })
      const failure = (code: number, message: string) => sendJson(res, 200, { jsonrpc: "2.0", id: body.id ?? null, error: { code, message } })
      if (body.jsonrpc !== "2.0") return failure(-32600, "Invalid JSON-RPC request")
      if (body.method?.startsWith("notifications/")) { res.statusCode = 202; res.end(); return }
      if (typeof body.id !== "string" && (typeof body.id !== "number" || !Number.isFinite(body.id))) return failure(-32600, "Requests require an id")
      if (body.method === "initialize") return reply({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "cogpit-sessions", version: "2" } })
      if (body.method === "ping") return reply({})
      if (body.method === "tools/list") {
        const sessionTools = Object.entries(tools).map(([name, { description }]) => ({
          name,
          description,
          inputSchema: {
            type: "object",
            properties: {
              argv: { type: "array", items: { type: "string" } },
              cwd: { type: "string" },
              callerSessionId: { type: "string" },
              commandId: { type: "string", description: "Stable ID for this logical action; reuse it on retries." },
            },
            required: ["argv"],
          },
        }))
        return reply({ tools: [threadMessageTool, ...sessionTools] })
      }
      if (body.method !== "tools/call") return failure(-32601, "Method not found")
      const name = body.params?.name
      const args = body.params?.arguments as Record<string, unknown> | undefined
      if (name === threadMessageTool.name) {
        const meta = body.params?._meta as Record<string, unknown> | undefined
        const source = meta?.threadId
        const item = meta?.itemId || meta?.callId
        const target = args?.threadId
        const prompt = args?.prompt
        if (typeof source !== "string" || !threadId.test(source) || typeof item !== "string" || !item) return failure(-32602, `Missing ${threadMessageAgent.displayName} thread or call identity`)
        if (typeof target !== "string" || !threadId.test(target) || source === target || typeof prompt !== "string" || !prompt.trim() || prompt.length > 50000 ||
            args?.hostId !== undefined && args.hostId !== "local" || Object.keys(args ?? {}).some(key => !["threadId", "hostId", "prompt"].includes(key))) return failure(-32602, "Expected another local thread and a nonempty prompt")
        if (await authorizeSession(req, res, { sessionId: source }, "interact") === null || await authorizeSession(req, res, { sessionId: target }, "interact") === null) return
        try {
          if ((await resolveSessionAgent(target)).kind !== threadMessageAgent.kind) {
            return failure(-32602, `Destination must be a local ${threadMessageAgent.displayName} thread`)
          }
          const commandId = "thread-" + createHash("sha256").update(source + "/" + item).digest("hex")
          const { delivery, receipt } = await localHost.send(target, formatThreadMessage(source, prompt), { commandId, intent: "steer", leadSessionId: source, req })
          const state = receipt?.state ?? delivery
          return reply({ content: [{ type: "text", text: JSON.stringify({ threadId: target, commandId, state, delivery: receipt?.delivery, error: receipt?.error }) }], isError: ["failed", "cancelled", "held"].includes(state) })
        } catch (error) { return failure(-32000, error instanceof Error ? error.message : "Could not message thread") }
      }
      if (typeof name !== "string" || !Object.hasOwn(tools, name) || !args || !Array.isArray(args.argv) || args.argv.length > 100 || args.argv.some((arg) => typeof arg !== "string" || arg.length > 50000)) return failure(-32602, "Unknown tool or invalid argv")
      const command = tools[name as keyof typeof tools].command
      const mutating = !readCommands.has(command) && !(command === "tasks" && !(args.argv as string[]).some((arg) => /^--(?:ack|cancel)(?:=|$)/.test(arg))) && !(command === "chat" && ["fetch", "members"].includes(String(args.argv[0])))
      if (mutating && (typeof args.commandId !== "string" || !/^[A-Za-z0-9_-]{8,128}$/.test(args.commandId))) return failure(-32602, "A stable commandId is required for mutations")
      const callerSessionId = typeof args.callerSessionId === "string" ? args.callerSessionId : undefined
      if (callerSessionId && await authorizeSession(req, res, { sessionId: callerSessionId }, "interact") === null) return
      try {
        const argv = [command, ...args.argv as string[]]
        if (["send", "answer", "transition"].includes(command)) argv.push("--command-id", String(args.commandId))
        if (command === "chat" && typeof args.commandId === "string") argv.push("--command-id", args.commandId)
        const result = await runSessionCli({ argv, cwd: typeof args.cwd === "string" ? args.cwd : process.cwd(), callerSessionId, invocationId: typeof args.commandId === "string" ? args.commandId : randomUUID(), scope: commandScope(req), admin: mayActHostWide(req), visible: visibilityFor(req), req })
        reply({ content: [{ type: "text", text: result.stdout || result.stderr }], isError: result.exitCode !== 0 })
      } catch (error) { failure(-32000, error instanceof Error ? error.message : "Session tool failed") }
    })
  })
}
