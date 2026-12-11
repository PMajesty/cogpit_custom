import { CodexAppServerError, CodexAppServerRpcError, type CodexAppServer } from "./codexAppServer"
import { setCuriousPreference } from "./curiousPreference"
import type { ThreadControl } from "./codexAppServerProtocol"

export type CodexThreadClient = Pick<CodexAppServer,
  "resumeThread" | "getActiveTurnId" | "getGoal" | "setGoal" | "clearGoal" | "steerTurn" | "interruptTurn"
>

export function createCodexThreadControl(client: CodexThreadClient & Partial<Pick<CodexAppServer, "call">>): ThreadControl {
  return {
    async releaseAccountThread(id) {
      if (!client.call || client.getActiveTurnId(id)) throw new CodexAppServerError("Finish the current turn before switching accounts")
      const reply = await client.call<{ status: string }>("thread/unsubscribe", { threadId: id })
      if (reply.status === "notLoaded") return
      // Unsubscribing is asynchronous. Wait for the writer to flush and release
      // its in-memory thread so a rapid switch back resumes the latest history.
      const deadline = Date.now() + 10000
      while ((await client.call<{ data: string[] }>("thread/loaded/list", {})).data.includes(id)) {
        if (Date.now() >= deadline) throw new CodexAppServerError("The thread is still open in the previous account")
        await new Promise(resolve => setTimeout(resolve, 50))
      }
    },
    async openAccountThread(id, path) {
      const result = await client.resumeThread(id, { path, excludeTurns: true })
      if (result.thread.id !== id) throw new CodexAppServerError("The account returned a different thread")
    },
    async setCuriousMode(id, enabled) {
      if (!client.call) throw new CodexAppServerError("Chat preferences are unavailable")
      await setCuriousPreference({ call: client.call.bind(client), getActiveTurnId: client.getActiveTurnId.bind(client) }, id, enabled)
    },
    async compact(id) {
      if (!client.call) throw new CodexAppServerError("Compaction is unavailable")
      if (client.getActiveTurnId(id)) throw new CodexAppServerError("Finish the current turn before compacting.")
      await client.resumeThread(id, { excludeTurns: true })
      return client.call("thread/compact/start", { threadId: id })
    },
    getGoal: (id) => client.getGoal(id),
    async setGoal(id, update, loadThread) {
      // Saving to a cold app-server persists the goal but won't schedule it.
      if (loadThread && !client.getActiveTurnId(id)) await client.resumeThread(id, { excludeTurns: true })
      return client.setGoal(id, { ...update, origin: "user" })
    },
    clearGoal: (id) => client.clearGoal(id, "user"),
    steerTurn: (id, input, turnId) => client.steerTurn(id, input, turnId),
    interruptTurn: (id, turnId) => client.interruptTurn(id, turnId),
  }
}

/** Keep the same status and error code when a native operation crosses worker IPC. */
export function codexThreadFailure(error: unknown) {
  if (error instanceof CodexAppServerRpcError) {
    return {
      status: error.code === -32602 ? 400 : error.code === -32601 ? 501 : 502,
      code: "CODEX_RPC_ERROR",
      details: { rpcCode: error.code },
    }
  }
  if (error instanceof CodexAppServerError) {
    const idle = error.message.startsWith("No active turn is known")
    return { status: idle ? 409 : 503, code: idle ? "NO_ACTIVE_TURN" : "CODEX_UNAVAILABLE" }
  }
  return undefined
}
