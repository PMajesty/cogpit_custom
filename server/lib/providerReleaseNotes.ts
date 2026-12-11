import { valid } from "semver"
import { descriptorFor, type AgentKind } from "../../shared/session/agent-descriptors"

// Keep only the rendered documents, without the release's binary asset metadata.
const documents = new Map<string, string>()

export async function providerReleaseNotes(provider: AgentKind, version: string): Promise<string | null> {
  const source = descriptorFor(provider).cli.releaseNotes
  if (!source || !valid(version)) return null
  const tag = source.tagPrefix + version
  const url = `https://api.github.com/repos/${source.repository}/releases/tags/${encodeURIComponent(tag)}`
  const cached = documents.get(url)
  if (cached) return cached
  const response = await fetch(url, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "Cogpit" },
    signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok) return null
  const release = await response.json() as { tag_name?: unknown; body?: unknown }
  if (release.tag_name !== tag || typeof release.body !== "string" || !release.body.trim()) return null
  if (documents.size >= 24) documents.delete(documents.keys().next().value!)
  documents.set(url, release.body)
  return release.body
}
