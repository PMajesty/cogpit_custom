import { curiousMessage } from "../../shared/curiousMode"
import { readSessionConfig, sessionConfigKey, updateSessionConfig } from "../lib/sessionConfigStore"
import type { AgentRuntime } from "./runtimeTypes"

/** Providers without a native context channel carry the preference on managed input. */
export function withManagedCuriosity(runtime: AgentRuntime): AgentRuntime {
  return {
    ...runtime,
    async start(request) {
      if (!request.curiousMode) return runtime.start(request)
      const started = await runtime.start({ ...request, message: curiousMessage(request.message ?? "", true) })
      await updateSessionConfig(sessionConfigKey(started.sessionId), () => ({ curiousMode: true }))
      return started
    },
    async send(id, request) {
      if (request.answerQuestion) return runtime.send(id, request)
      const { curiousMode } = await readSessionConfig(sessionConfigKey(id))
      return runtime.send(id, typeof curiousMode === "boolean"
        ? { ...request, message: curiousMessage(request.message ?? "", curiousMode) } : request)
    },
  }
}
