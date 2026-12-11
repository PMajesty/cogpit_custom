// @vitest-environment node
import { describe, expect, it, vi } from "vitest"
import { probeQCodeTeam, qcodeTeamProfile } from "../../agents/instanceConfigurations"

const sample = { host: "e-fixture.qcode.cc", key: "cr_unusedTestFixture" }

describe("QCode Team setup", () => {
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
