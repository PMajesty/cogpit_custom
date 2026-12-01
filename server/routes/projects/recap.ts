import type { IncomingMessage, ServerResponse } from "node:http"
import { DEFAULT_RECAP_MINUTES, recapPeriods } from "../../../shared/contracts/activityRecap"
import { isRecord } from "../../../shared/objects"
import { generateRecap } from "../../agents/activityRecap"
import { mayActHostWide } from "../../edition"
import { authorizeTranscript } from "../../edition/transcript"
import { sendJson, withJsonBody, type NextFn } from "../../http"

const pending = new Map<string, ReturnType<typeof generateRecap>>()
export function handleRecap(req: IncomingMessage, res: ServerResponse, next: NextFn) {
  if (req.method !== "POST" || (req.url && req.url !== "/")) return next()
  res.setHeader("Cache-Control", "no-store")
  if (!mayActHostWide(req)) return sendJson(res, 403, { error: "Host access required" })
  if (!req.headers["content-type"]?.startsWith("application/json")) return sendJson(res, 415, { error: "JSON required" })
  withJsonBody(req, res, async body => {
    if (!isRecord(body) || typeof body.dirName !== "string" || typeof body.fileName !== "string" || !body.fileName.endsWith(".jsonl"))
      return sendJson(res, 400, { error: "Choose a chat first." })
    const minutes = body.periodMinutes === undefined ? DEFAULT_RECAP_MINUTES : body.periodMinutes
    const period = recapPeriods.find(option => option.minutes === minutes)
    if (!period) return sendJson(res, 400, { error: "Unsupported recap period." })
    const transcript = await authorizeTranscript(req, res, { dirName: body.dirName, fileName: body.fileName }, "own")
    if (!transcript) return
    const path = transcript.filePath
    if (!path) return sendJson(res, 404, { error: "Chat history unavailable." })
    const key = JSON.stringify([path, period.minutes])
    let job = pending.get(key)
    if (!job) {
      job = generateRecap(path, period.minutes).finally(() => pending.delete(key))
      pending.set(key, job)
    }
    try { sendJson(res, 200, await job) } catch { sendJson(res, 503, { error: "Recap unavailable. Check your CLI sign-in and try again." }) }
  }, { maxBytes: 8192 })
}
