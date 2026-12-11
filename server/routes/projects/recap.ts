import type { IncomingMessage, ServerResponse } from "node:http"
import { DEFAULT_RECAP_MINUTES, recapPeriods } from "../../../shared/contracts/activityRecap"
import { isRecord } from "../../../shared/objects"
import { accountThreadAddress, switchedAccountBinding } from "../../agents/accountSwitchHistory"
import { storeForPath } from "../../agents"
import { generateRecap, recapHistory } from "../../agents/activityRecap"
import { RouteError, sendError } from "../../lib/routeError"
import { accessLevelOf, mayActHostWide } from "../../edition"
import { authorizeTranscript } from "../../edition/transcript"
import { sendJson, withJsonBody, type NextFn } from "../../http"

const pending = new Map<string, ReturnType<typeof generateRecap>>()
export function handleRecap(req: IncomingMessage, res: ServerResponse, next: NextFn) {
  if (req.method !== "POST" || (req.url && req.url !== "/")) return next()
  res.setHeader("Cache-Control", "no-store")
  if (!mayActHostWide(req)) return sendJson(res, 403, { error: "Host access required" })
  if (!req.headers["content-type"]?.startsWith("application/json")) return sendJson(res, 415, { error: "JSON required" })
  withJsonBody(req, res, async body => {
    if (!isRecord(body) || typeof body.dirName !== "string" || typeof body.fileName !== "string" || !/\.jsonl(?:\.zst)?$/.test(body.fileName))
      return sendJson(res, 400, { error: "Choose a chat first." })
    const minutes = body.periodMinutes === undefined ? DEFAULT_RECAP_MINUTES : body.periodMinutes
    const period = recapPeriods.find(option => option.minutes === minutes)
    if (!period) return sendJson(res, 400, { error: "Unsupported recap period." })
    const transcript = await authorizeTranscript(req, res, { dirName: body.dirName, fileName: body.fileName }, "own")
    if (!transcript) return
    let path = transcript.filePath
    if (!path) return sendJson(res, 404, { error: "Chat history unavailable." })
    try {
      const source = storeForPath(path)
      if (source?.descriptor.capabilities.nativeAccountSwitch) {
        const identity = await source.readIdentity(path)
        const active = identity && switchedAccountBinding(source.kind, identity.sessionId)
        if (active) {
          const address = await accountThreadAddress(active)
          const allowed = await authorizeTranscript(req, res, address, "own")
          if (!allowed) return
          if (!allowed.filePath) return sendJson(res, 404, { error: "Chat history unavailable." })
          path = allowed.filePath
        }
      }
      const history = await recapHistory(path, async id => await accessLevelOf(req, id) === "own")
      const key = JSON.stringify([history, period.minutes])
      let job = pending.get(key)
      if (!job) {
        job = generateRecap(path, period.minutes, history).finally(() => pending.delete(key))
        pending.set(key, job)
      }
      sendJson(res, 200, await job)
    } catch (error) {
      if (error instanceof RouteError) return sendError(res, error)
      sendJson(res, 503, { error: "Couldn’t read this chat or generate its recap. Try again." })
    }
  }, { maxBytes: 8192 })
}
