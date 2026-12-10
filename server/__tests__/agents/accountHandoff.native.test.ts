// @vitest-environment node
import { expect, it, vi } from "vitest"
import { createServer } from "node:http"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { gunzipSync, inflateSync, brotliDecompressSync, zstdDecompressSync } from "node:zlib"
import { createProviderInstance } from "../../agents/instanceConfigurations"
import { createInstanceRuntime } from "../../agents/instanceRuntime"
import { dirs } from "../../dirs"
import { descriptorFor } from "../../../shared/session/agent-descriptors"
import { readSessionConfig, sessionConfigKey } from "../../lib/sessionConfigStore"
import type { AgentRuntime } from "../../agents/runtimeTypes"

const notifications = vi.hoisted(() => vi.fn())
vi.mock("../../lib/notificationDelivery", () => ({ deliverNotification: notifications }))

it.skipIf(!process.env.COGPIT_NATIVE_CODEX)("runs and restores handoff independently through two real account workers", async () => {
  const root = process.env.COGPIT_ORCHESTRATION_ROOT!
  dirs.SESSION_CONFIG_DIR = join(root, "session-config")
  const requests: string[][] = [[], []]
  const runtimes: AgentRuntime[] = []
  const ids: string[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const bytes = Buffer.concat(chunks)
    const decode = { gzip: gunzipSync, deflate: inflateSync, br: brotliDecompressSync, zstd: zstdDecompressSync }[String(req.headers["content-encoding"])]
    if (!req.url?.endsWith("/responses")) { res.writeHead(404).end(); return }
    const account = req.url.startsWith("/0/") ? 0 : 1
    const body = JSON.parse((decode ? decode(bytes) : bytes).toString())
    const index = requests[account].push(body.model)
    const text = index === 1 ? "TASK_REFUSED. Synthetic account routing fixture." : "Benign fixture complete."
    const id = `response_${account}_${index}`, itemId = `${id}_message`
    const emit = (event: Record<string, unknown> & { type: string }) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    emit({ type: "response.created", response: { id, status: "in_progress", output: [] } })
    emit({ type: "response.output_item.added", output_index: 0, item: { id: itemId, type: "message", role: "assistant", content: [], status: "in_progress" } })
    emit({ type: "response.output_text.delta", item_id: itemId, output_index: 0, content_index: 0, delta: text })
    if (index === 1) await new Promise(resolve => setTimeout(resolve, 150))
    const item = { id: itemId, type: "message", role: "assistant", content: [{ type: "output_text", text }], status: "completed" }
    emit({ type: "response.output_item.done", output_index: 0, item })
    emit({ type: "response.completed", response: { id, status: "completed", output: [item], usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } } })
    res.end()
  })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const until = async (condition: () => boolean | Promise<boolean>) => {
    const deadline = Date.now() + 45000
    while (!await condition()) {
      if (Date.now() > deadline) {
        const states = await Promise.all(runtimes.map((runtime, index) => runtime.modelHandoff!.refresh!(ids[index])))
        throw new Error(`Account handoff timed out: ${JSON.stringify({ requests, states })}`)
      }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
  }
  try {
    const models = ["gpt-6.2-astra", "gpt-6.2-sol"]
    for (let index = 0; index < 2; index++) {
      const account = await createProviderInstance({ agent: "codex", label: `Fixture ${index}`, executable: process.env.COGPIT_NATIVE_CODEX })
      const port = (server.address() as { port: number }).port
      await writeFile(join(account.homeDir, "config.toml"), `model = "${models[index]}"
model_provider = "fixture"
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${port}/${index}/v1"
wire_api = "responses"
requires_openai_auth = false
`)
      const runtime = createInstanceRuntime(account, root)
      runtimes.push(runtime)
      const started = await runtime.start({ cwd: root, dirName: descriptorFor("codex").dirName.encode(root), model: models[index], message: "Run the harmless account handoff fixture." })
      ids.push(started.sessionId)
      await until(async () => requests[index].length >= 2 && (await runtime.modelHandoff!.refresh!(started.sessionId)).phase === "ready")
      expect(requests[index].slice(0, 2)).toEqual([models[index], "gpt-6.1-sol"])
      expect(await readSessionConfig(sessionConfigKey(started.sessionId))).toMatchObject({ modelHandoffReceipt: { preferred: { model: models[index] } } })
      await runtime.send(started.sessionId, { message: "Verify the next turn uses the preferred model.", filePath: started.filePath })
      await until(() => requests[index].length >= 3 && !runtime.activity(started.sessionId).running)
      expect(requests[index][2]).toBe(models[index])
    }
    expect(runtimes[0].modelHandoff!.status(ids[1]).preferredModel).toBeUndefined()
    await runtimes[0].modelHandoff!.configure(ids[0], false)
    expect((await runtimes[1].modelHandoff!.refresh!(ids[1])).enabled).toBe(true)
    for (const id of ids) expect(notifications).toHaveBeenCalledWith(expect.objectContaining({ nav: expect.objectContaining({ sessionId: id, dirName: expect.stringMatching(/^instance__/) }) }), "system")
  } finally {
    await Promise.all(runtimes.map(runtime => runtime.shutdown()))
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
}, 120000)
