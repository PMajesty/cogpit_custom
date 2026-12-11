import { existsSync } from "node:fs"
import { join } from "node:path"
import { openDatabase } from "../orchestration/database"
import { OrchestrationError } from "../orchestration/store"

// The native setter creates a new goal and can start a turn. Preserve the existing
// goal identity, accounting and deferred continuation together before resuming.
export function syncAccountGoal(sourceHome: string, targetHome: string, id: string, previouslyBound: boolean) {
  const name = "goals_1.sqlite"
  const sourcePath = join(sourceHome, name)
  if (!existsSync(sourcePath)) {
    if (previouslyBound) throw new OrchestrationError(409, "Previous account's goal store is unavailable")
    return
  }
  const source = openDatabase(sourcePath, { readOnly: true })
  try {
    source.exec("BEGIN")
    const goal = source.prepare("SELECT * FROM thread_goals WHERE thread_id=?").get(id)
    const deferred = source.prepare("SELECT 1 FROM thread_goal_continuation_deferrals WHERE thread_id=?").get(id)
    if (!goal && !deferred && !previouslyBound) return
    const targetPath = join(targetHome, name)
    if (!existsSync(targetPath)) throw new OrchestrationError(409, "Selected account's goal store is unavailable")
    const target = openDatabase(targetPath)
    try {
      target.exec("BEGIN IMMEDIATE")
      const old = target.prepare("SELECT goal_id FROM thread_goals WHERE thread_id=?").get(id)
      if (old && !previouslyBound && old.goal_id !== goal?.goal_id) throw new OrchestrationError(409, "Selected account already has an independent goal for this thread")
      target.prepare("DELETE FROM thread_goal_continuation_deferrals WHERE thread_id=?").run(id)
      target.prepare("DELETE FROM thread_goals WHERE thread_id=?").run(id)
      if (goal) {
        const columns = Object.keys(goal)
        if (!columns.every(key => /^[a-z_]+$/.test(key))) throw new Error("Unrecognized goal schema")
        target.prepare(`INSERT INTO thread_goals (${columns.join(",")}) VALUES (${columns.map(() => "?").join(",")})`).run(...Object.values(goal))
      }
      if (deferred) target.prepare("INSERT INTO thread_goal_continuation_deferrals(thread_id) VALUES (?)").run(id)
      target.exec("COMMIT")
    } finally { target.close() }
  } finally { source.close() }
}
