import { codexAppServer } from "../../agents/codexAppServer"
import { createCodexThreadControl, type CodexThreadClient } from "../../agents/codexThreadControl"
import type { UseFn } from "../../http"
import { handleGoal } from "./goals"
import { parseThreadId, pathParts, sendRouteError } from "./request"
import { handleThreadAction } from "./turns"
import { registerCodexSidebarRoutes } from "./sidebar"
import { registerCodexAttachmentRoutes } from "./attachments"
import { registerCodexSkillRoutes } from "./skills"
export { registerUsageResetRoutes } from "./usageReset"

export const NATIVE_NAVIGATION_ROUTES = [
  { id: "codex-sidebar", register: (use: UseFn) => registerCodexSidebarRoutes(use) },
  { id: "codex-attachments", register: (use: UseFn) => registerCodexAttachmentRoutes(use) },
] as const

export type { CodexThreadClient }

/**
 * Goals and direct turn control are Codex-only capabilities with no analogue in
 * the other CLIs, so they keep a route module of their own rather than being
 * pushed into `AgentRuntime` as three methods only one agent can answer.
 */
export function registerCodexThreadRoutes(
  use: UseFn,
  client: CodexThreadClient = codexAppServer,
): void {
  const control = createCodexThreadControl(client)
  registerCodexSkillRoutes(use)
  use("/api/codex/goals", (req, res, next) => {
    const parts = pathParts(req.url)
    if (
      parts.length !== 1 ||
      (req.method !== "GET" &&
        req.method !== "POST" &&
        req.method !== "DELETE")
    ) {
      next()
      return
    }
    try {
      const threadId = parseThreadId(parts[0])
      void handleGoal(req, res, control, threadId).catch((error) =>
        sendRouteError(res, error),
      )
    } catch (error) {
      sendRouteError(res, error)
    }
  })

  use("/api/codex/threads", (req, res, next) => {
    const parts = pathParts(req.url)
    if (
      req.method !== "POST" ||
      parts.length !== 2 ||
      (parts[1] !== "steer" && parts[1] !== "interrupt" && parts[1] !== "compact")
    ) {
      next()
      return
    }
    try {
      const threadId = parseThreadId(parts[0])
      void handleThreadAction(req, res, control, threadId, parts[1]).catch(
        (error) => sendRouteError(res, error),
      )
    } catch (error) {
      sendRouteError(res, error)
    }
  })
}
