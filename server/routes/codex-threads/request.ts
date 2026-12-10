import type { IncomingMessage, ServerResponse } from "node:http"
import type { SessionAccessLevel } from "../../../shared/contracts/sessionAccess"
import { isRecord } from "../../../shared/objects"
import { switchedAccountBinding } from "../../agents/accountSwitchHistory"
import { splitInstanceSessionId } from "../../../shared/session/instances"
import { codexThreadFailure } from "../../agents/codexThreadControl"
import type { JsonObject, ThreadControl } from "../../agents/codexAppServerProtocol"
import { AgentRuntimeError } from "../../agents/runtimeTypes"
import { authorizeSession, type ActivitySessionRef } from "../../edition"
import { HttpBodyError, readJsonBody, sendJson } from "../../http"
import { runtimeFor } from "../../agents/runtimes"

export function threadTarget(session: ActivitySessionRef, defaultThread: ThreadControl) {
  let instanceId: string
  try {
    ({ instanceId } = splitInstanceSessionId(session.sessionId))
  } catch {
    throw new RequestError(400, "INVALID_THREAD_ID", "The chat identifier is invalid")
  }
  const runtime = runtimeFor("codex", instanceId)
  const thread = instanceId === "default" ? defaultThread : runtime.threadControl
  if (!thread) throw new RequestError(501, "THREAD_CONTROL_UNAVAILABLE", "Native thread controls are unavailable for this account")
  return { thread, handoff: runtime.modelHandoff }
}

export class RequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

const THREAD_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/

/** A thread's session once the caller holds `level` on it; null after answering. */
export async function authorizeThread(
  req: IncomingMessage,
  res: ServerResponse,
  threadId: string,
  level: SessionAccessLevel,
): Promise<ActivitySessionRef | null> {
  const source = await authorizeSession(req, res, { sessionId: threadId }, level)
  if (!source) return null
  const active = switchedAccountBinding("codex", source.sessionId)
  const session = active && active.sessionId !== source.sessionId
    ? await authorizeSession(req, res, { sessionId: active.sessionId }, level) : source
  return session && { sessionId: session.sessionId, agent: "codex" }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function pathParts(url: string | undefined): string[] {
  return new URL(url || "/", "http://localhost").pathname
    .split("/")
    .filter(Boolean)
}

export function parseThreadId(segment: string | undefined, field = "threadId"): string {
  let value: string
  try {
    value = decodeURIComponent(segment ?? "")
  } catch {
    throw new RequestError(400, "INVALID_THREAD_ID", `${field} is invalid`)
  }
  if (!THREAD_ID_PATTERN.test(value)) {
    throw new RequestError(
      400,
      "INVALID_THREAD_ID",
      `${field} must be a valid Codex identifier`,
    )
  }
  return value
}

export async function readJsonObject(
  req: IncomingMessage,
  options: { allowEmpty?: boolean } = {},
): Promise<JsonObject> {
  let parsed: unknown
  try {
    parsed = await readJsonBody(req, options)
  } catch (error) {
    if (error instanceof HttpBodyError) {
      throw new RequestError(
        error.statusCode,
        error.statusCode === 413 ? "REQUEST_BODY_TOO_LARGE" : "INVALID_JSON",
        error.message,
      )
    }
    throw error
  }
  if (!isRecord(parsed)) {
    throw new RequestError(
      400,
      "INVALID_REQUEST",
      "Request body must be a JSON object",
    )
  }
  return parsed
}

export function sendRouteError(res: ServerResponse, error: unknown): void {
  if (error instanceof RequestError || error instanceof AgentRuntimeError) {
    sendJson(res, error.status, { error: error.message, code: error.code, ...(error instanceof AgentRuntimeError ? error.details : undefined) })
    return
  }
  const failure = codexThreadFailure(error)
  if (failure) {
    sendJson(res, failure.status, { error: errorMessage(error), code: failure.code, ...failure.details })
    return
  }
  sendJson(res, 500, {
    error: errorMessage(error),
    code: "INTERNAL_ERROR",
  })
}
