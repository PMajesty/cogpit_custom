// @vitest-environment node
import { createServer } from "node:http"
import { spawn } from "node:child_process"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { gunzipSync, inflateSync, brotliDecompressSync } from "node:zlib"
import { expect, it, vi } from "vitest"
import { CodexAppServer } from "../../agents/codexAppServer"
import { setCuriousPreference } from "../../agents/curiousPreference"
import { CURIOUS_PROMPT, CURIOUS_OFF } from "../../../shared/curiousMode"

const configs = vi.hoisted(() => new Map<string, Record<string, unknown>>())
vi.mock("../../lib/sessionConfigStore", () => ({
  sessionConfigKey: (id: string) => id,
  readSessionConfig: async (id: string) => configs.get(id) ?? {},
  updateSessionConfig: async (id: string, patch: () => Record<string, unknown>) => configs.set(id, patch()),
}))

it.skipIf(!process.env.COGPIT_NATIVE_CODEX)("carries the mode into a native Goal continuation and switches it off without starting a turn", async () => {
  const home = await mkdtemp(join(tmpdir(), "cogpit-curious-native-"))
  const requests: string[] = []
  let thread = ""
  let failure: unknown
  const server = createServer(async (req, res) => {
    try {
      if (!req.url?.includes("responses")) { res.writeHead(404); res.end(); return }
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(Buffer.from(chunk))
      const bytes = Buffer.concat(chunks)
      const decoders = { gzip: gunzipSync, br: brotliDecompressSync, deflate: inflateSync }
      const decode = decoders[req.headers["content-encoding"] as keyof typeof decoders]
      const body = JSON.parse((decode ? decode(bytes) : bytes).toString())
      requests.push(JSON.stringify(body))
      if (requests.length === 1) await client.setGoal(thread, { objective: "Check the fixture", status: "active", tokenBudget: 5000 })
      if (requests.length === 2) {
        await client.setGoal(thread, { status: "complete" })
        await setCuriousPreference(client, thread, false)
      }
      const id = "resp_" + requests.length
      const item = { type: "message", id: "msg_" + requests.length, role: "assistant", status: "completed", content: [{ type: "output_text", text: "Done.", annotations: [] }] }
      res.writeHead(200, { "Content-Type": "text/event-stream" })
      for (const event of [
        { type: "response.created", response: { id, status: "in_progress", output: [] } },
        { type: "response.output_item.added", output_index: 0, item: { ...item, content: [], status: "in_progress" } },
        { type: "response.output_item.done", output_index: 0, item },
        { type: "response.completed", response: { id, status: "completed", output: [item], usage: { input_tokens: 40, output_tokens: 2, total_tokens: 42 } } },
      ]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
      res.end()
    } catch (error) { failure = error; res.writeHead(500); res.end() }
  })
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  const port = (server.address() as { port: number }).port
  await writeFile(join(home, "config.toml"), `model="gpt-6.2-sol"\nmodel_provider="fixture"\n[model_providers.fixture]\nname="Fixture"\nwire_api="responses"\nbase_url="http://127.0.0.1:${port}/v1"\nrequires_openai_auth=false\n`)
  const client = new CodexAppServer({ command: process.env.COGPIT_NATIVE_CODEX, requestTimeoutMs: 10000,
    spawn: (cmd, args, opts) => spawn(cmd, args, { ...opts, env: { ...opts.env, CODEX_HOME: home, NO_PROXY: "*", HTTP_PROXY: "", HTTPS_PROXY: "", ALL_PROXY: "" } }),
  })
  let turns = 0
  client.subscribe(({ method }) => { if (method === "turn/started") turns++ })
  const wait = async (count: number) => {
    await vi.waitFor(() => {
      if (failure) throw failure
      expect(requests.length).toBe(count)
      expect(client.getActiveTurnId(thread)).toBeUndefined()
    }, { timeout: 17000, interval: 30 })
  }
  try {
    thread = (await client.startThread({ cwd: home })).thread.id
    await setCuriousPreference(client, thread, true, true)
    expect(client.getActiveTurnId(thread)).toBeUndefined()
    expect(requests).toHaveLength(0)
    await client.startTurn({ threadId: thread, input: [{ type: "text", text: "Check the fixture." }] })
    await wait(3)
    expect(turns).toBe(2)
    expect(requests[2]).toContain(CURIOUS_OFF)
    for (const request of requests.slice(0, 2)) expect(request).toContain(JSON.stringify(CURIOUS_PROMPT).slice(1,-1))
    expect((await client.getGoal(thread)).goal?.objective).toBe("Check the fixture")
    await setCuriousPreference(client, thread, true)
    const rpc = vi.spyOn(client, "call")
    await client.call("thread/compact/start", { threadId: thread })
    await vi.waitFor(() => {
      expect(rpc.mock.calls.some(([method]) => method === "thread/inject_items")).toBe(true)
      expect(client.getActiveTurnId(thread)).toBeUndefined()
    }, { timeout: 17000, interval: 30 })
    const before = requests.length
    await client.startTurn({ threadId: thread, input: [{ type: "text", text: "Check again." }] })
    await wait(before + 1)
    expect(requests.at(-1)).toContain(JSON.stringify(CURIOUS_PROMPT).slice(1,-1))
    await client.call("thread/unsubscribe", { threadId: thread })
    const loaded = async () => (await client.call<{ data: string[] }>("thread/loaded/list", {})).data.includes(thread)
    await vi.waitFor(async () => expect(await loaded()).toBe(false))
    await setCuriousPreference(client, thread, false)
    expect(await loaded()).toBe(false)
    expect(configs.get(thread)?.curiousModePending).toBe(true)
    await client.resumeThread(thread, { excludeTurns: true })
    expect(configs.get(thread)?.curiousModePending).toBeNull()
  } finally {
    await client.shutdown()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
}, 45000)
