// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { codexSessionConfig } from "../../agents/codexSessionConfig"
import { MEDIA_CONTEXT_APPEND } from "../../agents/replyContext"
import { BROWSER_CONTEXT_APPEND } from "../../browser/agentContext"
import { binDir, shimPath } from "../../browser/paths"
import { resetServerPortForTest, setServerPort } from "../../lib/portFile"

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cogpit-codex-config-"))
  vi.stubEnv("COGPIT_BROWSER_HOME", join(root, "browser"))
  vi.stubEnv("PATH", "/ordinary/bin")
  // An agent Cogpit started inherits one; the expectations below assume none.
  vi.stubEnv("COGPIT_PORT", undefined)
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

function installShim() {
  mkdirSync(binDir(), { recursive: true })
  writeFileSync(shimPath(), "#!/bin/sh\n", { mode: 0o755 })
}

describe("Codex session configuration", () => {
  const client = { call: vi.fn() }
  const compactionDefaults = {
    "features.async_compaction": true,
    "features.async_compaction_root_only": true,
  }

  beforeEach(() => { client.call.mockReset().mockResolvedValue({ config: {} }) })

  it("defaults to background compaction for main OpenAI threads on start and resume", async () => {
    expect(await codexSessionConfig(client, root)).toEqual({ developer_instructions: MEDIA_CONTEXT_APPEND, ...compactionDefaults })
    expect(client.call).toHaveBeenCalledWith("config/read", { cwd: root })
    for (const model_provider of [null, "openai"]) {
      client.call.mockResolvedValue({ config: { model_provider, features: { memories: false } } })
      expect(await codexSessionConfig(client, root, "resumed")).toMatchObject(compactionDefaults)
    }
  })

  it("leaves other providers and explicit compaction settings alone", async () => {
    for (const config of [
      { model_provider: "qcode" },
      { model_provider: "other" },
      { features: { async_compaction: false } },
      { features: { async_compaction: true } },
      { features: { async_compaction: { enabled: true, model_async_compact_threshold_percent: 70 } } },
    ]) {
      client.call.mockResolvedValue({ config })
      const overrides = await codexSessionConfig(client, root)
      for (const key of Object.keys(compactionDefaults)) expect(overrides).not.toHaveProperty([key])
    }
    client.call.mockResolvedValue({ config: { features: { async_compaction_root_only: false } } })
    const overrides = await codexSessionConfig(client, root)
    expect(overrides["features.async_compaction"]).toBe(true)
    expect(overrides).not.toHaveProperty(["features.async_compaction_root_only"])
  })

  it("reapplies the managed PATH after shell snapshots and supplies guidance without a skill", async () => {
    installShim()
    expect(await codexSessionConfig(client, root)).toEqual({
      ...compactionDefaults,
      "shell_environment_policy.set.PATH": `${binDir()}${delimiter}/ordinary/bin`,
      "shell_environment_policy.set.COGPIT_SESSION_ID": "",
      developer_instructions: `${MEDIA_CONTEXT_APPEND}\n\n${BROWSER_CONTEXT_APPEND}`,
    })
    expect(client.call).toHaveBeenCalledWith("config/read", { cwd: root })
    expect(process.env.PATH).toBe("/ordinary/bin")
  })

  it("uses the resumed identity instead of inheriting another session", async () => {
    installShim()
    vi.stubEnv("COGPIT_SESSION_ID", "wrong-session")
    expect((await codexSessionConfig(client, root, "resumed-session"))["shell_environment_policy.set.COGPIT_SESSION_ID"]).toBe("resumed-session")
    expect((await codexSessionConfig(client, root))["shell_environment_policy.set.COGPIT_SESSION_ID"]).toBe("")
  })

  it("preserves configured instructions and custom tool paths", async () => {
    installShim()
    client.call.mockResolvedValue({ config: {
      developer_instructions: "Keep the user's custom instructions.",
      shell_environment_policy: { set: { PATH: "/custom/tools:/usr/bin", KEEP_ME: "yes" } },
    } })
    const config = await codexSessionConfig(client, root)
    expect(config.developer_instructions).toBe(`Keep the user's custom instructions.\n\n${MEDIA_CONTEXT_APPEND}\n\n${BROWSER_CONTEXT_APPEND}`)
    expect(config["shell_environment_policy.set.PATH"]).toBe(`${binDir()}${delimiter}/custom/tools:/usr/bin`)
    expect(config).not.toHaveProperty("shell_environment_policy.set")
  })

  it("still puts the session CLI on PATH when agent-browser is not installed", async () => {
    mkdirSync(binDir(), { recursive: true })
    expect(await codexSessionConfig(client, root, "thread-1")).toEqual({
      ...compactionDefaults,
      "shell_environment_policy.set.PATH": `${binDir()}${delimiter}/ordinary/bin`,
      "shell_environment_policy.set.COGPIT_SESSION_ID": "thread-1",
      developer_instructions: MEDIA_CONTEXT_APPEND,
    })
  })

  it("tells the thread which port this server listens on", async () => {
    installShim()
    setServerPort(19999)
    try {
      for (const id of [undefined, "resumed-thread"]) {
        const config = await codexSessionConfig(client, root, id)
        expect(config["shell_environment_policy.set.COGPIT_PORT"]).toBe("19999")
        expect(config["mcp_servers.cogpit_threads"]).toMatchObject({ url: "http://127.0.0.1:19999/api/session-mcp", enabled_tools: ["send_message_to_thread"] })
      }
      client.call.mockResolvedValue({ config: { mcp_servers: { cogpit_threads: { enabled: false } } } })
      expect((await codexSessionConfig(client, root))["mcp_servers.cogpit_threads"]).toBeUndefined()
    } finally {
      resetServerPortForTest()
    }
  })

  it("keeps the Codex tools but disables hosted search for QCode only, independently of the thread model", async () => {
    client.call.mockResolvedValue({ config: { model_provider: "qcode", model: "claude-opus-5-5" } })
    const config = await codexSessionConfig(client, root)
    expect(config.web_search).toBe("disabled")
    expect(config.developer_instructions).toContain("When the answer depends on local files, use local filesystem tools")
    expect(config).not.toHaveProperty("features.shell_tool")
    client.call.mockResolvedValue({ config: { model_provider: "qcode", model: "gemini-4-neon" } })
    expect(await codexSessionConfig(client, root)).toHaveProperty("web_search", "disabled")
    client.call.mockResolvedValue({ config: { model_provider: "other", model: "claude-opus-5-5" } })
    expect(await codexSessionConfig(client, root)).not.toHaveProperty("web_search")
  })

  it("does not silently replace instructions if effective config cannot be read", async () => {
    installShim()
    client.call.mockRejectedValue(new Error("config unavailable"))
    await expect(codexSessionConfig(client, root)).rejects.toThrow("config unavailable")
  })
})
