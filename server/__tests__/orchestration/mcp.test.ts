// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"
import { collectRoutes, createMockReqRes, getRouteHandler } from "../http-fixtures"
const run = vi.hoisted(() => vi.fn())
vi.mock("../../sessionCli/commands", () => ({ runSessionCli: run }))
const send = vi.hoisted(() => vi.fn())
vi.mock("../../sessionHosts", () => ({ localHost: { send } }))
vi.mock("../../agents/runtimes", () => ({ resolveSessionAgent: async () => ({ kind: "codex" }) }))
import { registerSessionMcpRoutes } from "../../routes/session-mcp"

async function call(body: unknown, method = "POST") {
  const handler = getRouteHandler(collectRoutes(registerSessionMcpRoutes), "/api/session-mcp")
  const { req, res, next, sendBody } = createMockReqRes(method, "/", { body: JSON.stringify(body) })
  handler(req, res, next); sendBody()
  await vi.waitFor(() => expect(res.end).toHaveBeenCalled())
  return { status: res._getStatus(), body: JSON.parse(res._getData() || "null") }
}
beforeEach(() => { run.mockReset().mockResolvedValue({ exitCode: 0, stdout: "{}", stderr: "" }) })
describe("stateless session MCP", () => {
  it("initializes and advertises session receipts, permissions and durable tasks", async () => {
    expect((await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } })).body.result.protocolVersion).toBe("2025-03-26")
    const result = await call({ jsonrpc: "2.0", id: 2, method: "tools/list" })
    expect(result.body.result.tools.map((tool: { name: string }) => tool.name)).toEqual(expect.arrayContaining(["session_receipt", "session_approve", "session_tasks", "session_chat", "send_message_to_thread"]))
    expect((await call({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202)
    expect((await call({}, "GET")).status).toBe(405)
  })
  it("requires IDs for mutations, refuses prototype names and freezes the authoritative command ID", async () => {
    const request = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "session_send", arguments: { argv: ["native", "Hello"] } } }
    expect((await call(request)).body.error.code).toBe(-32602)
    expect((await call({ ...request, params: { ...request.params, name: "__proto__" } })).body.error.code).toBe(-32602)
    expect(run).not.toHaveBeenCalled()
    const arguments_ = { argv: ["native", "Hello", "--command-id", "untrusted-override"], commandId: "immutable-command-id" }
    expect((await call({ ...request, params: { ...request.params, arguments: arguments_ } })).body.result.isError).toBe(false)
    expect(run.mock.calls[0][0]).toMatchObject({ invocationId: "immutable-command-id", argv: ["send", ...arguments_.argv, "--command-id", "immutable-command-id"] })
  })
  it("attributes Codex messages to the runtime caller and reuses the same receipt on transport retries", async () => {
    const source = "01a22d8a-0000-7000-8000-000000000001"
    const target = "01a22d8a-0000-7000-8000-000000000002"
    const args = { hostId: "local", threadId: target, prompt: "--interrupt <&> checks passed" }
    const meta = { threadId: source, itemId: "tool-item-1" }
    const request = (args: object, meta: object) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "send_message_to_thread", arguments: args, _meta: meta } })
    send.mockResolvedValue({ delivery: "queued", receipt: { state: "queued" } })
    expect((await call(request(args, meta))).body.result.isError).toBe(false)
    expect((await call(request(args, meta))).body.result.isError).toBe(false)
    const [dest, body, options] = send.mock.calls[0]!
    expect(dest).toBe(target)
    expect(body).toContain("<input>--interrupt &lt;&amp;&gt; checks passed</input>")
    expect(options).toMatchObject({ intent: "steer", leadSessionId: source, commandId: send.mock.calls[1]![2].commandId })
    for (const [invalidArgs, invalidMeta] of [[args, {}], [{ ...args, hostId: "remote" }, meta], [{ ...args, threadId: source }, meta], [{ ...args, sourceThreadId: target }, meta]]) {
      expect((await call(request(invalidArgs!, invalidMeta!))).body.error.code).toBe(-32602)
    }
    expect(send).toHaveBeenCalledTimes(2)
  })
  it("allows chat reads and requires a stable ID to post or change listening", async () => {
    const request = (argv: string[], commandId?: string) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "session_chat", arguments: { argv, commandId } } })
    expect((await call(request(["fetch"])) ).body.result.isError).toBe(false)
    expect((await call(request(["members"])) ).body.result.isError).toBe(false)
    expect((await call(request(["post", "Finding"])) ).body.error.code).toBe(-32602)
    expect((await call(request(["listen", "off"])) ).body.error.code).toBe(-32602)
    expect((await call(request(["post", "Finding"], "mcp-chat-finding-001"))).body.result.isError).toBe(false)
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ argv: ["chat", "post", "Finding", "--command-id", "mcp-chat-finding-001"] }))
  })
})
