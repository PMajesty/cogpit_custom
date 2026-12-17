// @vitest-environment node
import { createHash } from "node:crypto"
import { readFileSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { expect, it } from "vitest"
import { configureAgentEnvironment, type LauncherSettings } from "../../agents/desktopLaunch"

it("only puts a verified adapter ahead of the selected profile's launcher", () => {
  const path = resolve("package.json")
  const data = readFileSync(path)
  const ticks = statSync(path, { bigint: true }).mtimeNs / 100n + 116444736000000000n
  const runtime = { path, size: data.length, utcTicks: ticks.toString() }
  const settings: LauncherSettings = {
    bin: "bin", codexHome: "profile", proxy: "proxy", noProxy: "localhost", bypass: "", imagePython: "python",
    transport: {
      adapter: "adapter", stock: runtime, local: runtime, manifest: path,
      version: JSON.parse(data.toString()).version,
      checksums: { [path]: createHash("sha256").update(data).digest("hex") },
    },
  }
  const env: NodeJS.ProcessEnv = { PATH: "system", CODEX_APP_TOOLS_PIPE_PATH: "old", COGPIT_PROVIDER_EXECUTABLE: "old" }
  configureAgentEnvironment(settings, env)
  expect(env).toMatchObject({
    PATH: "adapter;bin;system", CODEX_HOME: "profile",
    COGPIT_VERIFIED_UPDATE_ADAPTER: join("adapter", "codex.cmd"),
    COGPIT_VERIFIED_UPDATE_SHIM: join("bin", "codex.cmd"),
  })
  expect(env.CODEX_APP_TOOLS_PIPE_PATH).toBeUndefined()
  expect(env.COGPIT_PROVIDER_EXECUTABLE).toBeUndefined()

  settings.transport.checksums[path] = "changed"
  env.PATH = "system"
  configureAgentEnvironment(settings, env)
  expect(env.PATH).toBe("bin;system")
  expect(env.COGPIT_VERIFIED_UPDATE_ADAPTER).toBeUndefined()
  expect(env.COGPIT_VERIFIED_UPDATE_SHIM).toBeUndefined()
})
