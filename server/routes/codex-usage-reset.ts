import { codexAppServer, type CodexAppServer } from "../agents/codexAppServer"
import type { ConsumeAccountRateLimitResetCreditParams, ConsumeAccountRateLimitResetCreditResponse } from "../agents/generated/codex-protocol"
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
      const { idempotencyKey, accountId, creditId } = await readJsonObject(req)
      if (typeof idempotencyKey !== "string" || !/^[a-z0-9_-]{8,128}$/i.test(idempotencyKey)
        || (accountId !== null && (typeof accountId !== "string" || !accountId || accountId.length > 256))
        || (creditId !== undefined && (typeof creditId !== "string" || !creditId || creditId.length > 256))) {
        return sendJson(res, 400, { error: "Invalid usage reset request" })
      }

      const current = await client.call<{ accountId?: string | null }>("account/rateLimits/read")
      if ((current.accountId ?? null) !== accountId) {
        return sendJson(res, 409, { error: "Account changed. Check the balance and try again." })
      }
      const params: ConsumeAccountRateLimitResetCreditParams = {
        idempotencyKey,
        ...(typeof creditId === "string" ? { creditId } : {}),
      }
      const result = await client.call<ConsumeAccountRateLimitResetCreditResponse>("account/rateLimitResetCredit/consume", params)
      return sendJson(res, 200, result)
    } catch (error) {
      return sendRouteError(res, error)
    }
  })
}
