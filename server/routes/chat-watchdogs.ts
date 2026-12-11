import { authorizeSession, filterVisible } from "../edition"
import { sendJson, withJsonBody, type UseFn } from "../http"
import { listWatchdogs, updateWatchdogs, watchedChats } from "../lib/chatWatchdogs"
import { sendAgentError } from "./agentErrors"

export function registerChatWatchdogs(use: UseFn) {
  use("/api/chat-watchdogs", async (req, res, next) => {
    const params = new URL(req.url ?? "/", "http://localhost").searchParams
    const id = params.get("sessionId")
    if (req.method !== "GET" && req.method !== "POST") return next()
    try {
      if (req.method === "GET" && params.get("summary") === "1") {
        return sendJson(res, 200, await filterVisible(req, watchedChats(req), chat => ({ sessionId: chat.sessionId })))
      }
      if (!id) return sendJson(res, 400, { error: "sessionId is required" })
      if (await authorizeSession(req, res, { sessionId: id }, req.method === "GET" ? "view" : "interact") === null) return
      if (req.method === "GET") return sendJson(res, 200, listWatchdogs(req, id))
      withJsonBody<Record<string, unknown>>(req, res, async body => {
        try { sendJson(res, 200, await updateWatchdogs(req, id, body)) }
        catch (error) { sendAgentError(res, error, "Could not update chat watchdogs") }
      })
    } catch (error) { sendAgentError(res, error, "Could not access chat watchdogs") }
  })
}
