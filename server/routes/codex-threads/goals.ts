import type { IncomingMessage, ServerResponse } from "node:http"
import { GOAL_OBJECTIVE_LIMIT, goalObjectiveLength } from "../../../shared/session/goalObjective"
import type { JsonObject, ThreadGoalResponse } from "../../agents/codexAppServer"
import { handPrompt, reportSessionEvent, type ActivitySessionRef } from "../../edition"
import { sendJson } from "../../http"
import { authorizeThread, readJsonObject, RequestError, threadModelHandoff, type CodexThreadClient } from "./request"

const GOAL_STATUSES = new Set([
  "active",
  "paused",
  "blocked",
  "usageLimited",
  "budgetLimited",
  "complete",
])

type GoalUpdate = { objective?: string; status?: string; tokenBudget?: number | null }

function parseGoalUpdate(body: JsonObject): GoalUpdate {
  const update: GoalUpdate = {}
  if (Object.hasOwn(body, "objective")) {
    const objective = typeof body.objective === "string" ? body.objective.trim() : ""
    if (!objective || goalObjectiveLength(objective) > GOAL_OBJECTIVE_LIMIT) {
      throw new RequestError(
        400,
        "INVALID_GOAL",
        `objective must be a non-empty string of at most ${GOAL_OBJECTIVE_LIMIT} characters`,
      )
    }
    update.objective = objective
  }
  if (Object.hasOwn(body, "status")) {
    if (typeof body.status !== "string" || !GOAL_STATUSES.has(body.status)) {
      throw new RequestError(400, "INVALID_GOAL", "status is invalid")
    }
    update.status = body.status
  }
  if (Object.hasOwn(body, "tokenBudget")) {
    if (
      body.tokenBudget !== null &&
      (!Number.isSafeInteger(body.tokenBudget) ||
        (body.tokenBudget as number) <= 0)
    ) {
      throw new RequestError(
        400,
        "INVALID_GOAL",
        "tokenBudget must be a positive integer or null",
      )
    }
    update.tokenBudget = body.tokenBudget as number | null
  }
  if (Object.keys(update).length === 0) {
    throw new RequestError(
      400,
      "INVALID_GOAL",
      "At least one goal field is required",
    )
  }
  return update
}

/**
 * Set a goal, handing its objective over as a prompt that starts a turn: the
 * agent works toward it in the turns the goal drives, now or once it resumes,
 * so those turns are the setter's.
 */
async function setGoal(
  req: IncomingMessage,
  client: CodexThreadClient,
  session: ActivitySessionRef,
  update: GoalUpdate,
  receivedAt: number,
): Promise<ThreadGoalResponse> {
  const { objective, ...settings } = update
  const set = async () => {
    const control = threadModelHandoff(session)
    if (update.status && update.status !== "active" && objective === undefined) await control?.cancelPending(session.sessionId)
    else await control?.supersede(session.sessionId)
    // A cold app-server persists goal changes, but only a loaded thread schedules continuations.
    if (update.status === "active" || (objective !== undefined && !update.status)) {
      if (!await control?.prepare?.(session.sessionId) && !client.getActiveTurnId(session.sessionId)) {
        await client.resumeThread(session.sessionId, { excludeTurns: true })
      }
    }
    const result = await client.setGoal(session.sessionId, { ...update, origin: "user" })
    if (update.status === "active" || objective !== undefined) control?.resume(session.sessionId)
    return result
  }
  const result = objective === undefined
    ? await set()
    : await handPrompt(req, { receivedAt, route: "goal", session, input: objective }, set, "started")
  if (Object.keys(settings).length > 0) reportSessionEvent(req, "session.goal", session, settings)
  return result
}

export async function handleGoal(
  req: IncomingMessage,
  res: ServerResponse,
  client: CodexThreadClient,
  threadId: string,
): Promise<void> {
  if (req.method === "GET") {
    const session = await authorizeThread(req, res, threadId, "view")
    if (session) sendJson(res, 200, await client.getGoal(session.sessionId))
    return
  }
  if (req.method === "POST") {
    const update = parseGoalUpdate(await readJsonObject(req))
    const receivedAt = Date.now()
    const session = await authorizeThread(req, res, threadId, "interact")
    if (session) sendJson(res, 200, await setGoal(req, client, session, update, receivedAt))
    return
  }
  const session = await authorizeThread(req, res, threadId, "interact")
  if (!session) return
  await threadModelHandoff(session)?.cancelPending(session.sessionId)
  const result = await client.clearGoal(session.sessionId, "user")
  if (result.cleared) reportSessionEvent(req, "session.goal", session, { cleared: true })
  sendJson(res, 200, result)
}
