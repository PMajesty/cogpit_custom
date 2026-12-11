import { allRuntimes } from "../agents/runtimes"
import { handoffModelChanges, type HandoffReceipt } from "../agents/codexHandoff"
import { authorizeSession, handPrompt } from "../edition"
import { readJsonBody, sendJson, type UseFn } from "../http"
import { readSessionConfig, sessionConfigKey, setAutomaticHandoff } from "../lib/sessionConfigStore"
import { splitInstanceSessionId } from "../../shared/session/instances"

export function registerModelHandoffRoutes(use: UseFn): void {
  use("/api/model-handoff/", async (req, res, next) => {
    const id = decodeURIComponent(new URL(req.url ?? "/", "http://localhost").pathname.slice(1))
    if (!/^[\w-]{1,128}$/.test(id)) return next()
    if (req.method !== "GET" && req.method !== "POST") return next()
    if (!await authorizeSession(req, res, { sessionId: id }, req.method === "GET" ? "view" : "interact")) return
    try {
      const body = req.method === "POST" ? await readJsonBody(req) : null
      if (req.method === "POST" && (!body || typeof body !== "object" || Array.isArray(body))) return sendJson(res, 400, { error: "Expected a model handoff settings object." })
      const change = body as { enabled?: unknown; action?: unknown } | null
      const { instanceId } = splitInstanceSessionId(id)
      const runtime = allRuntimes().find((runtime) => (runtime.instanceId ?? "default") === instanceId && runtime.modelHandoff)
      const control = runtime?.modelHandoff
      if (!control) {
        if (typeof change?.enabled === "boolean") await setAutomaticHandoff(sessionConfigKey(id), change.enabled)
        const config = await readSessionConfig(sessionConfigKey(id))
        return sendJson(res, req.method === "GET" || typeof change?.enabled === "boolean" ? 200 : 409, {
          enabled: config.automaticHandoff !== false, phase: "pending", temporaryModel: "",
          modelChanges: handoffModelChanges(config.modelHandoffReceipt as Partial<HandoffReceipt> | undefined),
          message: "Cogpit has not confirmed readiness for this turn.",
        })
      }
      if (req.method === "POST") {
        if (typeof change?.enabled === "boolean") await control.configure(id, change.enabled)
        else if (change?.action === "continue") await handPrompt(req, { receivedAt: Date.now(), route: "steer", session: { sessionId: id, agent: runtime!.kind }, input: control.prompt }, () => control.continue(id), runtime!.activity(id).running ? "steered" : "started")
        else if (change?.action === "restore") await control.restore(id)
        else return sendJson(res, 400, { error: "Specify enabled or action: continue." })
      }
      const status = await (control.refresh?.(id) ?? control.status(id))
      // Cold chats still expose their durable choice and recovery history.
      const config = status.preferredModel ? null : await readSessionConfig(sessionConfigKey(id))
      return sendJson(res, 200, config ? {
        ...status, enabled: config.automaticHandoff !== false,
        modelChanges: handoffModelChanges(config.modelHandoffReceipt as Partial<HandoffReceipt> | undefined),
      } : status)
    } catch (error) {
      return sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) })
    }
  })
}
