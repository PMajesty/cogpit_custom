import { AGENT_KINDS } from "../../shared/session/agent-descriptors"
import { sendJson, withJsonBody, type UseFn } from "../http"
import { allRuntimes } from "../agents/runtimes"
import { providerReleaseNotes } from "../lib/providerReleaseNotes"
import {
  getProviderUpdates,
  isProviderUpdateId,
  runProviderUpdate,
} from "../lib/providerUpdates"

/** Spelled from the registry, so a fourth agent cannot leave the message stale. */
const KNOWN_PROVIDERS = AGENT_KINDS.map((kind) => `"${kind}"`)
const KNOWN_PROVIDERS_MESSAGE = `provider must be ${
  KNOWN_PROVIDERS.slice(0, -1).join(", ")
}, or ${KNOWN_PROVIDERS[KNOWN_PROVIDERS.length - 1]}`

/**
 * GET  /api/provider-updates      — version advisory for each agent CLI.
 * POST /api/provider-updates/run  — run the upgrade for one provider.
 *
 * The run endpoint only ever executes a command Cogpit derived itself from the
 * binary's install path; the request body picks a provider, never a command.
 */
export function registerProviderUpdateRoutes(use: UseFn) {
  use("/api/provider-updates", async (req, res, next) => {
    if (req.method !== "GET") return next()
    const url = new URL(req.url || "/", "http://localhost")
    if (url.pathname === "/notes") {
      const provider = url.searchParams.get("provider")
      if (!isProviderUpdateId(provider)) return sendJson(res, 400, { error: "Unknown provider." })
      try {
        const body = await providerReleaseNotes(provider, url.searchParams.get("version") ?? "")
        return sendJson(res, body ? 200 : 404, { body })
      } catch {
        return sendJson(res, 502, { error: "Release notes are temporarily unavailable." })
      }
    }
    if (url.pathname !== "/") return next()

    try {
      sendJson(res, 200, { providers: await getProviderUpdates(url.searchParams.get("refresh") === "1") })
    } catch (err) {
      sendJson(res, 500, { error: String(err) })
    }
  })

  use("/api/provider-updates/run", (req, res, next) => {
    if (req.method !== "POST") return next()

    withJsonBody<{ provider?: unknown; version?: unknown }>(req, res, async (body) => {
      if (!isProviderUpdateId(body?.provider)) {
        sendJson(res, 400, { error: KNOWN_PROVIDERS_MESSAGE })
        return
      }
      try {
        const result = await runProviderUpdate(body.provider, typeof body.version === "string" ? body.version : undefined)
        if (result.status === "succeeded") {
          for (const runtime of allRuntimes()) {
            if (runtime.kind === body.provider) runtime.cliUpdated?.()
          }
        }
        sendJson(res, result.status === "failed" ? 500 : 200, result)
      } catch (err) {
        sendJson(res, 500, { error: String(err) })
      }
    })
  })
}
