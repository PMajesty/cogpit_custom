import { AgentRuntimeError, isSessionStarting, type AgentRuntime } from "./runtimeTypes"

/**
 * A send can already be resuming a thread before its turn is visible in
 * activity(). Keep that window and a transcript replacement mutually exclusive,
 * including the trip to a named account's worker. Ordinary sends may still
 * overlap (steering). Only this runtime and this session are reserved.
 */
export function withThreadHistory(runtime: AgentRuntime): AgentRuntime {
  const release = runtime.threadControl?.releaseAccountThread
  if (!release) return runtime
  const editing = new Set<string>()
  const sending = new Map<string, number>()
  return {
    ...runtime,
    async send(id, request) {
      if (editing.has(id)) return { delivery: "busy" }
      sending.set(id, (sending.get(id) ?? 0) + 1)
      try {
        return await runtime.send(id, request)
      } finally {
        const remaining = sending.get(id)! - 1
        if (remaining) sending.set(id, remaining)
        else sending.delete(id)
      }
    },
    async withHistoryEdit(id, edit) {
      const activity = runtime.activity(id)
      if (editing.has(id) || sending.has(id) || isSessionStarting(id) || activity.running || activity.agentsRunning) {
        throw new AgentRuntimeError(409, "SESSION_BUSY", "Finish the active turn before restoring history")
      }
      editing.add(id)
      try {
        // Even idle writers can lock the rollout on Windows and reuse stale
        // in-memory history on every OS. Measure the transcript after flushing.
        try {
          await release(id)
        } catch (error) {
          throw new AgentRuntimeError(409, "SESSION_BUSY", error instanceof Error ? error.message : "Could not release the session for restore")
        }
        return await edit()
      } finally {
        editing.delete(id)
      }
    },
  }
}
