// @vitest-environment node
import { afterEach, expect, it, vi } from "vitest"
import { providerReleaseNotes } from "../../lib/providerReleaseNotes"

afterEach(() => vi.unstubAllGlobals())

it("reads the official tag and caches its Markdown without its download assets", async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ tag_name: "rust-v1.2.3", body: "## New features" }) })
  vi.stubGlobal("fetch", fetch)
  expect(await providerReleaseNotes("codex", "1.2.3")).toBe("## New features")
  expect(await providerReleaseNotes("codex", "1.2.3")).toBe("## New features")
  expect(fetch).toHaveBeenCalledExactlyOnceWith("https://api.github.com/repos/openai/codex/releases/tags/rust-v1.2.3", expect.anything())
})

it("limits lookups to known release repositories and version tags", async () => {
  const fetch = vi.fn()
  vi.stubGlobal("fetch", fetch)
  expect(await providerReleaseNotes("codex", "nightly/notes")).toBeNull()
  expect(await providerReleaseNotes("acp", "1.0.0")).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})
