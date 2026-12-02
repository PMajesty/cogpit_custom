import { isAbsolute } from "node:path"
import type { SlashSuggestion } from "../../../shared/contracts/projectTools"
import { runtimeFor } from "../../agents/runtimes"
import { sendJson, type UseFn } from "../../http"
import { hostAdminRoute } from "../hostAdminRoute"
import { sendRouteError } from "./request"

export function registerCodexSkillRoutes(
  use: UseFn,
  list: (cwd: string | undefined, instanceId: string) => Promise<SlashSuggestion[]> =
    (cwd, instanceId) => runtimeFor("codex", instanceId).listSkills!(cwd),
): void {
  hostAdminRoute(use, "/api/codex/skills", "Host administrator access required", async (req, res) => {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET")
      return sendJson(res, 405, { error: "Method not allowed" })
    }
    const query = new URL(req.url || "/", "http://localhost").searchParams
    const cwd = query.get("cwd") ?? undefined
    const instanceId = query.get("instanceId") ?? "default"
    if ((cwd !== undefined && (!isAbsolute(cwd) || cwd.length > 4096 || cwd.includes("\0")))
      || !/^[a-z0-9-]{1,128}$/i.test(instanceId)) {
      return sendJson(res, 400, { error: "Invalid skill discovery request" })
    }
    try {
      return sendJson(res, 200, { suggestions: await list(cwd, instanceId) })
    } catch (error) {
      return sendRouteError(res, error)
    }
  })
}
