import { curiosityLevel } from "../../shared/curiousMode"
import { resolveSessionAgent, runtimeFor } from "../agents/runtimes"
import { authorizeSession, filterVisible } from "../edition"
import { readJsonBody, sendJson, type UseFn } from "../http"
import { listCuriousSessions, readSessionConfig, sessionConfigKey, updateSessionConfig } from "../lib/sessionConfigStore"
import { sendAgentError } from "./agentErrors"

export function registerCuriousModeRoutes(use: UseFn) {
  use("/api/curious-mode/", async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "PUT") return next()
    try {
      const url = new URL(req.url ?? "/", "http://localhost")
      if (req.method === "GET" && url.pathname === "/" && url.searchParams.get("summary") === "1") {
        const chats = await listCuriousSessions()
        const visible = await filterVisible(req, chats, chat => chat)
        return sendJson(res, 200, url.searchParams.get("levels") === "1" ? visible : visible.map(chat => chat.sessionId))
      }
      const sessionId = decodeURIComponent(url.pathname.slice(1))
      if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,249}$/.test(sessionId)) return sendJson(res, 400, { error: "Invalid chat ID" })
      const session = await authorizeSession(req, res, { sessionId }, req.method === "GET" ? "view" : "interact")
      if (!session) return
      const id = session.sessionId
      const key = sessionConfigKey(id)
      if (req.method === "GET") {
        const level = curiosityLevel((await readSessionConfig(key)).curiousMode) ?? "off"
        return sendJson(res, 200, { enabled: level !== "off", level })
      }
      const body = await readJsonBody<{ enabled?: unknown; level?: unknown }>(req)
      const level = curiosityLevel(body?.level === undefined && typeof body?.enabled === "boolean" ? body.enabled : body?.level)
      if (!level) return sendJson(res, 400, { error: "Invalid curiosity level" })
      const { kind, instanceId } = await resolveSessionAgent(id)
      const runtime = runtimeFor(kind, instanceId)
      if (runtime.threadControl?.setCuriousMode) await runtime.threadControl.setCuriousMode(id, level)
      else await updateSessionConfig(key, () => ({ curiousMode: level }))
      return sendJson(res, 200, { enabled: level !== "off", level })
    } catch (error) {
      return sendAgentError(res, error, "Could not update Curious mode")
    }
  })
}
