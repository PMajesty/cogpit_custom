import { join } from "node:path"
import { openDatabase, type SqliteDatabase } from "../orchestration/database"
import { agentHomeDir } from "../config"
import { deliverNotification } from "../lib/notificationDelivery"
import { projectDirNameFor } from "../../shared/session/agent-descriptors"
import { HANDOFF_MODEL } from "./handoffReceipt"

function modelName(model: string): string {
  return model.replace(/^gpt-/i, "GPT-").replace(/-(astra|sol)$/i, (_, name: string) => ` ${name[0].toUpperCase()}${name.slice(1)}`)
}

export async function notifyModelHandoff(threadId: string, transition: "fallback" | "returned", preferredModel: string, cwd?: string): Promise<void> {
  let title = `Chat ${threadId.slice(0, 8)}`
  let project = cwd
  let db: SqliteDatabase | undefined
  try {
    // Reading the indexed row avoids scanning a potentially huge transcript.
    db = openDatabase(join(agentHomeDir("codex"), "state_5.sqlite"), { readOnly: true })
    const row = db.prepare("SELECT name, title, cwd FROM threads WHERE id = ?").get(threadId)
    if (row) {
      title = String(row.name || row.title || title).split("\n")[0].slice(0, 80)
      project ||= typeof row.cwd === "string" ? row.cwd : undefined
    }
  } catch { /* Older/missing native indexes still get a useful notification. */ }
  finally { db?.close() }
  if (project?.startsWith("\\\\?\\")) project = project.slice(4)
  deliverNotification({
    title: `Automatic handoff · ${title}`,
    body: transition === "fallback"
      ? `Switched to ${modelName(HANDOFF_MODEL)} for this segment. Next: ${modelName(preferredModel)}.`
      : `Segment finished. Back to ${modelName(preferredModel)}.`,
    nav: { sessionId: threadId, dirName: project ? projectDirNameFor("codex", project) : null },
    foregroundToast: true,
  })
}
