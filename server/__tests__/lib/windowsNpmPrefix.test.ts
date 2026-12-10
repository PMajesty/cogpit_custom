// @vitest-environment node
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { windowsNpmPrefix } from "../../lib/windowsNpmPrefix"
import { buildUpdateCommand } from "../../lib/providerUpdates"

let root: string
let prefix: string
let packageDir: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "provider-update-"))
  prefix = join(root, "Global packages")
  packageDir = join(prefix, "node_modules", "@openai", "codex")
  mkdirSync(packageDir, { recursive: true })
  writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: "@openai/codex" }))
})
afterEach(() => rmSync(root, { force: true, recursive: true }))

it("attributes the npm command shim to the prefix containing its package", () => {
  const shim = join(prefix, "codex.cmd")
  writeFileSync(shim, '@echo off\n"%_prog%" "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\n')
  expect(windowsNpmPrefix(shim, "codex", "@openai/codex")).toBe(prefix)
  writeFileSync(shim, 'rem "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\nother.exe %*')
  expect(windowsNpmPrefix(shim, "codex", "@openai/codex")).toBeUndefined()
})

it.runIf(process.platform === "win32")("targets the verified npm prefix and the exact release through a Windows environment wrapper", () => {
  const binary = join(packageDir, "vendor", "bin", "codex.exe")
  mkdirSync(join(packageDir, "vendor", "bin"), { recursive: true })
  writeFileSync(binary, "")
  const shim = join(root, "codex.cmd")
  writeFileSync(shim, `@echo off\r\nsetlocal\r\n"${binary}" -c option=true %*\r\nexit /b %errorlevel%\r\n`)
  const npmPrefix = windowsNpmPrefix(shim, "codex", "@openai/codex")
  expect(npmPrefix).toBe(prefix)
  expect(buildUpdateCommand("codex", "npm", { npmPrefix, version: "0.174.0" })?.args)
    .toContainEqual(prefix)
  expect(buildUpdateCommand("codex", "npm", { npmPrefix, version: "0.174.0" })?.args.at(-1))
    .toBe("@openai/codex@0.174.0")
  writeFileSync(join(packageDir, "package.json"), '{"name":"different"}')
  expect(windowsNpmPrefix(shim, "codex", "@openai/codex")).toBeUndefined()
})

it.runIf(process.platform === "win32")("identifies only the desktop adapter that startup verified", () => {
  const adapter = join(root, "adapter.cmd")
  const stock = join(prefix, "codex.cmd")
  writeFileSync(stock, '"%_prog%" "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*')
  writeFileSync(adapter, '@echo off\nother.exe %*')
  vi.stubEnv("COGPIT_VERIFIED_UPDATE_ADAPTER", adapter)
  vi.stubEnv("COGPIT_VERIFIED_UPDATE_SHIM", stock)
  try {
    expect(windowsNpmPrefix(adapter, "codex", "@openai/codex")).toBe(prefix)
    expect(windowsNpmPrefix(join(root, "unrelated.cmd"), "codex", "@openai/codex")).toBeUndefined()
    writeFileSync(join(packageDir, "package.json"), '{"name":"different"}')
    expect(windowsNpmPrefix(adapter, "codex", "@openai/codex")).toBeUndefined()
  } finally { vi.unstubAllEnvs() }
})
