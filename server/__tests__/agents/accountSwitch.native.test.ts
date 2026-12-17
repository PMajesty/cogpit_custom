// @vitest-environment node
import { writeNativeFixture } from "./nativeFixture"
import { expect, it, vi } from "vitest"
import { openDatabase } from "../../orchestration/database"
import { randomUUID } from "node:crypto"
import { spawn } from "node:child_process"
import { createServer, IncomingMessage } from "node:http"
import { Socket } from "node:net"
import { transitionConversation } from "../../lib/conversationTransition"
import { runtimeFor } from "../../agents/runtimes"
import { removeInstanceRuntime } from "../../agents/instanceRuntimes"
import * as profilesConfig from "../../agents/instanceConfigurations"
import { dirs } from "../../dirs"
import { orchestrationStore } from "../../orchestration/storage"
import { link, mkdtemp, mkdir, readFile, rm, stat, unlink, writeFile } from "node:fs/promises"
import { gunzipSync, inflateSync, brotliDecompressSync, zstdCompressSync, zstdDecompressSync } from "node:zlib"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { CodexAppServer } from "../../agents/codexAppServer"
import { createCodexThreadControl } from "../../agents/codexThreadControl"
import { createProviderInstance } from "../../agents/instanceConfigurations"
import { createCodexStore } from "../../agents/codexStore"
import { accountSwitchHistory } from "../../agents/accountSwitchHistory"
import { continuationContext } from "../../agents/continuationContext"
import { nativeBinding } from "../../agents/nativeBindings"

it.skipIf(!process.env.COGPIT_NATIVE_CODEX).each(["inline", "compressed", "paginated", "worker"] as const)("continues a %s native thread across two accounts and back", async historyMode => {
  const home = await mkdtemp(join(tmpdir(), "account-switch-"))
  const profiles = await Promise.all(["First", "Second"].map(label => createProviderInstance({ label, agent: "codex", executable: process.env.COGPIT_NATIVE_CODEX })))
  const configDir = dirs.SESSION_CONFIG_DIR
  dirs.SESSION_CONFIG_DIR = join(process.env.COGPIT_ORCHESTRATION_ROOT!, "session-config")
  const clients: CodexAppServer[] = []
  const hits = [0, 0]
  const prompts: string[] = []
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = Buffer.concat(chunks)
    const decode = { gzip: gunzipSync, deflate: inflateSync, br: brotliDecompressSync, zstd: zstdDecompressSync }[String(req.headers["content-encoding"])]

    if (!req.url?.endsWith("/responses")) { res.writeHead(404).end(); return }
    const index = req.url.startsWith("/0/") ? 0 : 1
    prompts.push((decode ? decode(body) : body).toString())
    hits[index]++
    const id = "resp_" + index + "_" + hits[index]
    const item = { id: id + "_message", type: "message", role: "assistant", content: [{ type: "output_text", text: id }], status: "completed" }
    res.writeHead(200, { "Content-Type": "text/event-stream" })
    for (const event of [
      { type: "response.created", response: { id, status: "in_progress", output: [] } },
      { type: "response.output_item.done", output_index: 0, item },
      { type: "response.completed", response: { id, status: "completed", output: [item], usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 } } },
    ]) res.write("event: " + event.type + "\ndata: " + JSON.stringify(event) + "\n\n")
    res.end()
  })
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done))
  try {
    for (const [i, profile] of profiles.entries()) {
      const port = (server.address() as { port: number }).port
      await mkdir(profile.homeDir, { recursive: true })
      await writeNativeFixture(profile.homeDir, "gpt-6.2-astra", port, i)
      clients.push(new CodexAppServer({ command: process.env.COGPIT_NATIVE_CODEX,
        spawn: (cmd, args, opts) => spawn(cmd, args, { ...opts, env: { ...opts.env, CODEX_HOME: profile.homeDir, NO_PROXY: "*", HTTP_PROXY: "", HTTPS_PROXY: "", ALL_PROXY: "" } }),
      }))
    }
    const { thread } = await clients[0].startThread({ cwd: home, ...(historyMode === "paginated" ? { historyMode } : {}) })
    const attachment = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    const send = async (client: CodexAppServer, text: string) => {
      const image = historyMode === "worker" && text === "marker-one" ? [{ type: "image" as const, url: attachment }] : []
      const result = await client.startTurn({ threadId: thread.id, input: [{ type: "text", text, text_elements: [] }, ...image] })
      expect(await client.waitForCompletion(thread.id, result.turn.id)).toMatchObject({ isError: false })
    }
    await send(clients[0], "marker-one")
    if (historyMode === "worker") await send(clients[0], "shared context ".repeat(10000) + "marker-beyond-excerpt")
    const base = (await createCodexStore(profiles[0].homeDir).findSessionFile(thread.id))!
    let path = base
    if (historyMode === "paginated") {
      await createCodexThreadControl(clients[0]).releaseAccountThread!(thread.id)
      const bytes = await readFile(base)
      const lines = bytes.toString().trimEnd().split("\n").map(line => JSON.parse(line))
      const header = lines[0]
      expect(header.payload.history_mode).toBe("paginated")
      const boundary = Math.max(...lines.map(line => line.ordinal ?? 0)) + 1
      header.payload.history_base = { thread_id: thread.id, end_ordinal_exclusive: boundary, end_byte_offset: bytes.length }
      header.ordinal = boundary
      path = base.replace(/\.jsonl$/, "_" + randomUUID() + ".jsonl")
      await writeFile(path, JSON.stringify(header) + "\n")
      // A native continuation changes the thread index to the newly allocated file.
      const index = openDatabase(join(profiles[0].homeDir, "state_5.sqlite"))
      try { index.prepare("UPDATE threads SET rollout_path=? WHERE id=?").run(path, thread.id) } finally { index.close() }
      await clients[0].resumeThread(thread.id, { path, excludeTurns: true })
      await send(clients[0], "marker-continuation")
    }
    await clients[0].setGoal(thread.id, { objective: "Retain this exact goal across account switches", status: "paused", tokenBudget: 12345 })
    const { instanceSessionId } = await import("../../../shared/session/instances")
    if (historyMode === "compressed") {
      await createCodexThreadControl(clients[0]).releaseAccountThread!(thread.id)
      await writeFile(path + ".zst", zstdCompressSync(await readFile(path)))
      await unlink(path)
      const index = openDatabase(join(profiles[0].homeDir, "state_5.sqlite"))
      try { index.prepare("UPDATE threads SET rollout_path=? WHERE id=?").run(path + ".zst", thread.id) } finally { index.close() }
    }
    let binding = await nativeBinding(instanceSessionId(profiles[0].id, thread.id), "codex", historyMode === "compressed" ? path + ".zst" : path)
    const recent = await continuationContext(binding.filePath!, 8192, async () => true)
    if (historyMode !== "worker") expect(recent.match(/marker-one/g)).toHaveLength(1)
    if (historyMode === "paginated") {
      expect(recent).toContain("marker-continuation")
      const restricted = await continuationContext(binding.filePath!, 8192, async () => false)
      expect(restricted).not.toContain("marker-one")
      expect(restricted).toContain("marker-continuation")
    }
    if (historyMode === "worker") {
      // Only the two loopback fixture providers may stand in for native accounts.
      await createCodexThreadControl(clients[0]).releaseAccountThread!(thread.id)
      await expect(profilesConfig.requireNativeAccount("codex", profiles[0].id)).rejects.toThrow("native accounts")
      vi.spyOn(profilesConfig, "requireNativeAccount").mockImplementation(async (_, id) => {
        expect(profiles.some(profile => profile.id === id)).toBe(true)
      })
      const store = orchestrationStore()
      const original = store.ensureConversation(binding)
      for (const [to, marker, revision] of [[1, "marker-two", 1], [0, "marker-three", 2]] as const) {
        const input = { mode: "switch-account" as const, agent: "codex" as const, instanceId: profiles[to].id,
          sessionId: binding.sessionId, commandId: randomUUID(), expectedRevision: revision }
        const req = new IncomingMessage(new Socket())
        const switched = await transitionConversation(req, input)
        expect(await transitionConversation(req, input)).toEqual(switched)
        binding = store.conversation(original.id)!.binding
        expect(binding.sessionId).toBe(instanceSessionId(profiles[to].id, thread.id))
        expect(store.previousSessionId(binding)).toBeNull()
        const runtime = runtimeFor("codex", profiles[to].id)
        expect((await runtime.threadControl!.getGoal(binding.sessionId)).goal?.objective).toContain("exact goal")
        const turn = await runtime.send(binding.sessionId, { message: marker, filePath: binding.filePath })
        if (turn.completion) await expect(turn.completion).resolves.toMatchObject({ isError: false })
        await expect.poll(() => runtime.activity(binding.sessionId).running).toBe(false)
        for (const item of ["marker-one", attachment, "marker-beyond-excerpt", "marker-two", ...(to === 0 ? ["marker-three"] : [])]) {
          expect(prompts.at(-1)!.split(item), item).toHaveLength(2)
        }
      }
      expect(hits).toEqual([3, 1])
      expect(recent).not.toContain("marker-one")
      return
    }
    for (const [from, to, marker] of [[0, 1, "marker-two"], [1, 0, "marker-three"]] as const) {
      const next = await accountSwitchHistory(binding, profiles[to].id)
      expect(next.fileName.endsWith(path.split(/[\\/]/).at(-1)!)).toBe(true)
      if (historyMode === "paginated" && to === 0) {
        // Recreate the old client layout in the formerly active account only.
        const savedBase = base + ".saved"
        await link(base, savedBase)
        await unlink(base)
        await link(path, base)
        const index = openDatabase(join(profiles[to].homeDir, "state_5.sqlite"))
        try { index.prepare("UPDATE threads SET rollout_path=? WHERE id=?").run(base, thread.id) } finally { index.close() }
        await expect(next.attach(false)).rejects.toThrow("different history")
        await next.attach(true)
        expect((await stat(base, { bigint: true })).ino).toBe((await stat(savedBase, { bigint: true })).ino)
      } else await next.attach(to === 0)
      await createCodexThreadControl(clients[from]).releaseAccountThread!(thread.id)
      const expectedGoal = (await clients[from].getGoal(thread.id)).goal
      await clients[to].getGoal(thread.id)
      next.syncGoal(to === 0)
      expect((await clients[to].getGoal(thread.id)).goal).toEqual(expectedGoal)
      await createCodexThreadControl(clients[to]).openAccountThread!(thread.id, next.binding.filePath)
      await send(clients[to], marker)
      binding = next.binding
    }
    expect(hits).toEqual([historyMode === "paginated" ? 3 : 2, 1])
    expect(prompts.at(-2)).toContain("marker-one")
    for (const marker of ["marker-one", "marker-two", "marker-three"]) expect(prompts.at(-1)).toContain(marker)
    if (historyMode === "paginated") expect(prompts.at(-1)).toContain("marker-continuation")
    await createCodexThreadControl(clients[0]).releaseAccountThread!(thread.id)
    await expect.poll(() => readFile(binding.filePath!, "utf8")).toContain("marker-three")
    await clients[0].clearGoal(thread.id)
    const back = await accountSwitchHistory(binding, profiles[1].id)
    back.syncGoal(true)
    expect((await clients[1].getGoal(thread.id)).goal).toBeNull()
  } finally {
    vi.restoreAllMocks()
    await Promise.all(profiles.map(profile => removeInstanceRuntime(profile.id)))
    dirs.SESSION_CONFIG_DIR = configDir
    await Promise.all(clients.map(client => client.shutdown()))
    server.closeAllConnections()
    await new Promise<void>(done => server.close(() => done()))
    for (const profile of profiles) {
      expect(resolve(profile.homeDir)).toBe(resolve(process.env.COGPIT_ORCHESTRATION_ROOT!, "provider-instances", profile.id))
      await rm(profile.homeDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    }
    expect(resolve(home).startsWith(join(resolve(tmpdir()), "account-switch-"))).toBe(true)
    await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
}, 90000)
