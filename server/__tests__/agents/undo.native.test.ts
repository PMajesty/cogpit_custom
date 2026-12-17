// @vitest-environment node
import { expect, it, vi } from "vitest"
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { join } from "node:path"
import { brotliDecompressSync, gunzipSync, inflateSync, zstdDecompressSync } from "node:zlib"
import { descriptorFor } from "../../../shared/session/agent-descriptors"
import { cutLineForTurnCount, formatFor } from "../../../shared/session/agents"
import { UNDO_TRANSACTION_PATH, type UndoSessionMutation } from "../../../shared/contracts/undo"
import { createProviderInstance } from "../../agents/instanceConfigurations"
import { runtimeFor } from "../../agents/runtimes"
import { dirs } from "../../dirs"
import { registerUndoRoutes } from "../../routes/undo"
import { collectRoutes, createMockReqRes, getRouteHandler } from "../http-fixtures"
import { writeNativeFixture } from "./nativeFixture"

vi.mock("../../lib/notificationDelivery", () => ({ deliverNotification: vi.fn() }))

it.skipIf(!process.env.COGPIT_NATIVE_CODEX)("rewrites a loaded account rollout and resumes only the restored history", async () => {
  const root = process.env.COGPIT_ORCHESTRATION_ROOT!
  const originalDir = dirs.UNDO_DIR
  dirs.UNDO_DIR = join(root, "undo-history")
  const prompts: string[] = []
  const server = createServer(async (req, res) => {
    if (!req.url?.endsWith("/responses")) { res.writeHead(404).end(); return }
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const bytes = Buffer.concat(chunks)
    const decode = { gzip: gunzipSync, deflate: inflateSync, br: brotliDecompressSync, zstd: zstdDecompressSync }[String(req.headers["content-encoding"])]
    const id = "resp_" + prompts.push((decode ? decode(bytes) : bytes).toString())
    const item = { id: id + "_message", type: "message", role: "assistant", content: [{ type: "output_text", text: id }], status: "completed" }
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    for (const event of [
      { type: "response.created", response: { id, status: "in_progress", output: [] } },
      { type: "response.output_item.done", output_index: 0, item },
      { type: "response.completed", response: { id, status: "completed", output: [item], usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } } },
    ]) res.write("event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n")
    res.end()
  })
  const account = await createProviderInstance({ agent: "codex", label: "Undo fixture", executable: process.env.COGPIT_NATIVE_CODEX })
  const runtime = runtimeFor(account.agent, account.id)
  try {
    await new Promise<void>(done => server.listen(0, "127.0.0.1", done))
    const model = "gpt-6.2-astra"
    await writeNativeFixture(account.homeDir, model, (server.address() as { port: number }).port)
    const { sessionId, dirName, fileName, filePath } = await runtime.start({
      cwd: root, dirName: descriptorFor(account.agent).dirName.encode(root), model, message: "marker-retained",
    })
    const lines = async () => (await readFile(filePath, "utf8")).split("\n").filter(Boolean)
    await vi.waitFor(async () => {
      expect(prompts).toHaveLength(1)
      expect(runtime.activity(sessionId).running).toBe(false)
      expect((await lines()).some(line => JSON.parse(line).payload?.type === "task_complete")).toBe(true)
    }, { timeout: 30000 })
    const send = async (message: string) => {
      const result = await runtime.send(sessionId, { message, filePath })
      await expect(result.completion).resolves.toMatchObject({ isError: false })
    }
    await send("marker-removed")
    const full = await lines()
    const format = formatFor(account.agent)
    expect(format.turnBoundaries(full.map(line => JSON.parse(line)))).toHaveLength(2)
    const kept = full.slice(0, cutLineForTurnCount(format, full, 1))
    expect(format.status(kept.map(line => JSON.parse(line))).status).toBe("completed")
    const removed = full.slice(kept.length)
    expect(removed.join("\n")).toContain("marker-removed")
    const handler = getRouteHandler(collectRoutes(registerUndoRoutes), UNDO_TRANSACTION_PATH)
    const apply = async (mutation: UndoSessionMutation) => {
      const body = JSON.stringify({ operations: [], session: { dirName, fileName, mutation }, state: { sessionId, branches: [] } })
      const { req, res, next, sendBody } = createMockReqRes("POST", UNDO_TRANSACTION_PATH, { body })
      const pending = handler(req, res, next)
      sendBody()
      await pending
      expect(res._getStatus(), res._getData()).toBe(200)
    }
    await apply({ type: "truncate", expectedLineCount: full.length, keepLines: kept.length })
    expect(await lines()).toEqual(kept)
    await apply({ type: "append", expectedLineCount: kept.length, lines: removed })
    expect(await lines()).toEqual(full)
    await apply({ type: "splice", expectedLineCount: full.length, keepLines: kept.length, lines: [] })
    await send("marker-after")
    expect(prompts.at(-1)).toContain("marker-after")
    expect(prompts.at(-1)).toContain("marker-retained")
    expect(prompts.at(-1)).not.toContain("marker-removed")
  } finally {
    dirs.UNDO_DIR = originalDir
    await runtime.shutdown()
    server.closeAllConnections()
    await new Promise<void>(done => server.close(() => done()))
  }
}, 90000)
