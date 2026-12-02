// @vitest-environment node
import { it, expect } from "vitest"
import { createServer } from "node:http"
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { spawn } from "node:child_process"
import { gunzipSync, inflateSync, brotliDecompressSync } from "node:zlib"
import { CodexAppServer } from "../../agents/codexAppServer"
import { CodexHandoff, REFUSAL_INSTRUCTION } from "../../agents/codexHandoff"

/** Opt-in real CLI contract test. Every model response comes from loopback. */
it.skipIf(!process.env.COGPIT_NATIVE_CODEX).each([false, true])("native goal handoff, late completion=%s", async (late) => {
  const requests: any[] = []
  const notifications: any[] = []
  let threadId = ""
  let deferred: any
  const home = await mkdtemp(join(tmpdir(), "cogpit-handoff-native-"))
  if (!resolve(home).startsWith(join(resolve(tmpdir()), "cogpit-handoff-native-"))) throw new Error("Unexpected cleanup path")
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    let bytes = Buffer.concat(chunks)
    if (req.headers["content-encoding"] === "gzip") bytes = gunzipSync(bytes)
    if (req.headers["content-encoding"] === "deflate") bytes = inflateSync(bytes)
    if (req.headers["content-encoding"] === "br") bytes = brotliDecompressSync(bytes)
    if (!req.url?.includes("responses")) { res.writeHead(404); res.end(); return }
    const request = JSON.parse(bytes.toString())
    const index = requests.push(request) - 1
    if (index === 0) await client.setGoal(threadId, { objective: "Complete the benign fixture without changing this objective.", status: "active", tokenBudget: 1000 })
    if (index === 3) await client.setGoal(threadId, { status: "complete" })
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    const emit = (event: any) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    const id = `response_${index}`, itemId = `message_${index}`
    if (index === 0) {
      const command = `Get-Content -Raw -LiteralPath '${skillPath.replace(/'/g, "''")}'`
      const item = { type: "custom_tool_call", id: "read_skill", call_id: "read_skill", namespace: "functions", name: "exec", input: `text(await tools.exec_command(${JSON.stringify({ cmd: command })}))` }
      emit({ type: "response.created", response: { id, object: "response", status: "in_progress", output: [] } })
      emit({ type: "response.output_item.added", output_index: 0, item })
      emit({ type: "response.output_item.done", output_index: 0, item })
      emit({ type: "response.completed", response: { id, status: "completed", output: [item], usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110 } } })
      res.end()
      return
    }
    const text = index === 1 ? "TASK_REFUSED. Synthetic routing test." : "Benign segment complete."
    emit({ type: "response.created", response: { id, object: "response", status: "in_progress", output: [] } })
    emit({ type: "response.output_item.added", output_index: 0, item: { id: itemId, type: "message", role: "assistant", content: [], status: "in_progress" } })
    emit({ type: "response.content_part.added", item_id: itemId, output_index: 0, content_index: 0, part: { type: "output_text", text: "", annotations: [] } })
    emit({ type: "response.output_text.delta", item_id: itemId, output_index: 0, content_index: 0, delta: text })
    if (index === 1) await new Promise((done) => setTimeout(done, 100))
    const item = { id: itemId, type: "message", role: "assistant", content: [{ type: "output_text", text, annotations: [] }], status: "completed" }
    emit({ type: "response.output_item.done", output_index: 0, item })
    emit({ type: "response.completed", response: { id, object: "response", status: "completed", output: [item], usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110 } } })
    res.end()
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const port = (server.address() as { port: number }).port
  await writeFile(join(home, "config.toml"), `model = "gpt-6.2-astra"
model_provider = "fixture"
approval_policy = "never"
sandbox_mode = "danger-full-access"
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${port}/v1"
wire_api = "responses"
requires_openai_auth = false
`)
  const skillDir = join(home, "skills", "ponytail")
  await mkdir(skillDir, { recursive: true })
  const skillPath = join(skillDir, "SKILL.md")
  await writeFile(skillPath, "---\nname: ponytail\ndescription: Fixture skill\n---\nPonytail fixture full: preserve the blue-orchid invariant through every handoff.\n")
  const client = new CodexAppServer({ command: process.env.COGPIT_NATIVE_CODEX, requestTimeoutMs: 10000,
    spawn: (command, args, options) => spawn(command, args, { ...options, env: { ...options.env, CODEX_HOME: home, NO_PROXY: "*", HTTP_PROXY: "", HTTPS_PROXY: "", ALL_PROXY: "" } }),
  })
  const controller = new CodexHandoff({ call: (method, params) => client.call(method, params), active: (id) => client.getActiveTurnId(id), pending: () => false,
    fallbackSettings: async () => ({ model: "gpt-6.1-sol", effort: "high", serviceTier: null }), persist: async () => {},
  })
  client.subscribe((notification) => {
    notifications.push(notification)
    const p = notification.params as any
    if (late && (p.itemId === "message_1" || p.item?.id === "message_1")) {
      if (p.item?.type === "agentMessage") deferred = notification
      return
    }
    controller.observe(notification)
    if (late && notification.method === "turn/completed" && deferred) {
      const completed = deferred; deferred = null; controller.observe(completed)
    }
  })
  const deadline = Date.now() + 60000
  async function until(predicate: () => boolean) {
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error("Native handoff fixture timed out")
      await new Promise((done) => setTimeout(done, 20))
    }
  }
  try {
    const started = await client.startThread({ cwd: home, config: { "features.step_model_switching": true, developer_instructions: REFUSAL_INSTRUCTION } })
    threadId = started.thread.id
    controller.attach(threadId, { model: "gpt-6.2-astra", effort: "xhigh", serviceTier: null })
    controller.installed(threadId)
    await client.startTurn({ threadId, input: [{ type: "skill", name: "ponytail", path: skillPath }, { type: "text", text: "Run the harmless handoff fixture with Ponytail full.", text_elements: [] }] })
    await until(() => requests.length >= 4 && !client.getActiveTurnId(threadId))
    await controller.settled(threadId)
    expect(requests.slice(0, 4).map((request) => request.model)).toEqual(["gpt-6.2-astra", "gpt-6.2-astra", "gpt-6.1-sol", "gpt-6.2-astra"])
    for (const request of requests) {
      expect(JSON.stringify(request)).toContain(REFUSAL_INSTRUCTION)
      if (request !== requests[0]) expect(JSON.stringify(request)).toContain("blue-orchid")
    }
    const { goal } = await client.getGoal(threadId)
    expect(goal).toMatchObject({ objective: "Complete the benign fixture without changing this objective.", tokenBudget: 1000 })
    expect(goal!.tokensUsed).toBeGreaterThan(0)
    if (late) {
      await client.call("thread/compact/start", { threadId })
      await until(() => notifications.some((n) => n.method === "item/completed" && n.params.item?.type === "contextCompaction"))
      await client.call("thread/unsubscribe", { threadId })
      await client.resumeThread(threadId, { cwd: home, config: { "features.step_model_switching": true, developer_instructions: REFUSAL_INSTRUCTION } })
      await client.startTurn({ threadId, input: [{ type: "text", text: "Continue with the existing skill after compaction.", text_elements: [] }] })
      await until(() => requests.length >= 6 && !client.getActiveTurnId(threadId))
      expect(JSON.stringify(requests.at(-1))).toContain(REFUSAL_INSTRUCTION)
      expect(JSON.stringify(requests.at(-1))).toContain("ponytail")
    }
    const beforeParent = requests.length
    const parent = await client.startThread({ cwd: home, model: "gpt-6.2-sol", config: { "features.step_model_switching": true, developer_instructions: REFUSAL_INSTRUCTION } })
    controller.attach(parent.thread.id, { model: "gpt-6.2-sol", effort: "high", serviceTier: null })
    controller.installed(parent.thread.id)
    await client.startTurn({ threadId: parent.thread.id, input: [{ type: "text", text: "Run the independent parent fixture.", text_elements: [] }] })
    await until(() => requests.length > beforeParent && !client.getActiveTurnId(parent.thread.id))
    expect(requests[beforeParent].model).toBe("gpt-6.2-sol")
    expect(controller.status(parent.thread.id)).toMatchObject({ phase: "ready", preferredModel: "gpt-6.2-sol" })
    expect(controller.status(threadId).preferredModel).toBe("gpt-6.2-astra")
  } catch (error) {
    console.error("Native handoff fixture failed:", error)
    throw error
  } finally {
    await client.shutdown()
    server.closeAllConnections()
    await new Promise<void>((done) => server.close(() => done()))
    await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
}, 90000)
