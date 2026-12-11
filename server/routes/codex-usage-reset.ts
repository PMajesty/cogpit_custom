import { codexAppServer, type CodexAppServer } from "../agents/codexAppServer"
import { consumeUsageReset } from "../agents/codexUsageReset"
import { runtimeFor } from "../agents/runtimes"
import { sendJson, type UseFn } from "../http"
import { readJsonObject, sendRouteError } from "./codex-threads/request"
import { hostAdminRoute } from "./hostAdminRoute"

export function registerCodexUsageResetRoutes(use: UseFn, client: Pick<CodexAppServer, "call"> = codexAppServer): void {
  hostAdminRoute(use, "/api/codex/usage/reset", "Host administrator access required", async (req, res) => {
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST")
      return sendJson(res, 405, { error: "Method not allowed" })
    }
    try {
      const { idempotencyKey, accountId, creditId, instanceId = "default" } = await readJsonObject(req)
      if (typeof instanceId !== "string" || !/^[a-z0-9-]{1,128}$/i.test(instanceId)
        || typeof idempotencyKey !== "string" || !/^[a-z0-9_-]{8,128}$/i.test(idempotencyKey)
        || (accountId !== null && (typeof accountId !== "string" || !accountId || accountId.length > 256))
        || (creditId !== undefined && (typeof creditId !== "string" || !creditId || creditId.length > 256))) {
        return sendJson(res, 400, { error: "Invalid usage reset request" })
      }

      const request = { accountId, idempotencyKey, ...(typeof creditId === "string" ? { creditId } : {}) }
      const redeem = instanceId === "default"
        ? (input: typeof request) => consumeUsageReset(client, input)
        : runtimeFor("codex", instanceId).consumeUsageReset
      if (!redeem) return sendJson(res, 501, { error: "Usage resets are unavailable for this account." })
      const result = await redeem(request)
      if (result === null) return sendJson(res, 409, { error: "Account changed. Check the balance and try again." })
      return sendJson(res, 200, result)
    } catch (error) {
      return sendRouteError(res, error)
    }
  })
}
