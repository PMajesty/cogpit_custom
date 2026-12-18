// @vitest-environment node
import { describe, expect, it, vi } from "vitest"
import { mkdtemp, writeFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { configuredModelProvider, probeQCodeTeam, qcodeTeamProfile } from "../../agents/instanceConfigurations"

const sample = { host: "e-fixture.qcode.cc", key: "cr_unusedTestFixture" }

describe("QCode Team setup", () => {
  it("only identifies the desktop gateway on its exact loopback addresses", async () => {
    const homeDir = await mkdtemp(join(tmpdir(), "qcode-connection-"))
    const instance = { homeDir, agent: "codex" as const, id: "local", label: "fixture", createdAt: 0 }
    try {
      for (const [base, local] of [
        ["http://127.0.0.1:19542/v1", true], ["http://127.0.0.1:19543/v1/", true],
        ["http://127.0.0.1:19543/v1/other", false], ["https://e-fixture.qcode.cc/openai", false],
      ] as const) {
        await writeFile(join(homeDir, "config.toml"), `model_provider="qcode"\n[model_providers.qcode]\nbase_url="${base}"`)
        expect(!!(await configuredModelProvider(instance)).localQCode).toBe(local && process.platform === "win32" && !process.env.COGPIT_QCODE_WORKSPACE)
      }
    } finally { await rm(homeDir, { recursive: true, force: true }) }
  })
  it.each([160000, 240000])("reads the owning catalog threshold %i without exposing prompts", async (autoCompact) => {
    const homeDir = await mkdtemp(join(tmpdir(), "cogpit-limits-"))
    const catalog = join(homeDir, "qcode-models.json")
    const instance = { homeDir, agent: "codex" as const, id: String(autoCompact), label: "fixture", createdAt: 0 }
    try {
      await writeFile(join(homeDir, "config.toml"), `model_provider="qcode"\nmodel="demo"\nmodel_catalog_json='${catalog}'`)
      await writeFile(catalog, JSON.stringify({ models: [{ slug: "demo", context_window: 500000, max_context_window: 800000, auto_compact_token_limit: autoCompact, base_instructions: "secret" }] }))
      const info = await configuredModelProvider(instance)
      const limits = { window: 500000, maximum: 800000, autoCompact }
      expect(info.modelLimits).toEqual({ demo: limits, "": limits })
      await writeFile(catalog, "{")
      expect(await configuredModelProvider(instance)).toEqual({ provider: "qcode" })
    } finally { await rm(homeDir, { recursive: true, force: true }) }
  })
  it.each(["http://e-fixture.qcode.cc", "e-fixture.qcode.cc.evil.tld", "e-fixture.qcode.cc/openai", "127.0.0.1"])("refuses a non-team hostname: %s", (host) => {
    expect(() => qcodeTeamProfile({ ...sample, host })).toThrow("Team hostname")
  })
  it("does not accept line breaks in credentials", () => {
    expect(() => qcodeTeamProfile({ ...sample, key: "test-value\r\nheader: spoofed" })).toThrow("valid QCode Team API key")
  })
  it("keeps the key out of TOML and sends only a short diagnostic to the documented route", async () => {
    const request = vi.fn(async () => Response.json({ object: "response", status: "completed" })) as unknown as typeof fetch
    expect(qcodeTeamProfile(sample).toml).toContain('base_url = "https://e-fixture.qcode.cc/openai"')
    expect(qcodeTeamProfile(sample).toml).not.toContain(sample.key)
    await expect(probeQCodeTeam(sample, request)).resolves.toBe("/openai")
    expect(request).toHaveBeenCalledExactlyOnceWith("https://e-fixture.qcode.cc/openai/responses", expect.objectContaining({ redirect: "error", body: expect.stringContaining("Reply OK.") }))
  })
  it("tries the alternate documented base after a missing route", async () => {
    const request = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 })).mockResolvedValueOnce(Response.json({ object: "response", status: "completed" }))
    const base = await probeQCodeTeam(sample, request)
    expect(request).toHaveBeenNthCalledWith(2, "https://e-fixture.qcode.cc/openai/v1/responses", expect.objectContaining({ redirect: "error" }))
    expect(qcodeTeamProfile(sample, base).toml).toContain('base_url = "https://e-fixture.qcode.cc/openai/v1"')
  })
  it("reports denied access and never returns an upstream response body", async () => {
    const request = vi.fn(async () => new Response("secret-error-in-fixture", { status: 403 })) as unknown as typeof fetch
    await expect(probeQCodeTeam(sample, request)).rejects.toThrow("rejected the key")
  })
})
