import { curiosityLevel, curiousMessage } from "../../shared/curiousMode"
import { readSessionConfig, sessionConfigKey, updateSessionConfig } from "../lib/sessionConfigStore"
import type { AgentRuntime } from "./runtimeTypes"

/** Providers without a native context channel carry the preference on managed input. */
export function withManagedCuriosity(runtime: AgentRuntime): AgentRuntime {
  return {
    ...runtime,
    async start(request) {
      if (!request.curiousMode) return runtime.start(request)
      const started = await runtime.start({ ...request, message: curiousMessage(request.message ?? "", request.curiousMode) })
      await updateSessionConfig(sessionConfigKey(started.sessionId), () => ({ curiousMode: request.curiousMode }))
      return started
    },
    async send(id, request) {
      if (request.answerQuestion) return runtime.send(id, request)
      const curiousMode = curiosityLevel((await readSessionConfig(sessionConfigKey(id))).curiousMode)
      return runtime.send(id, curiousMode
        ? { ...request, message: curiousMessage(request.message ?? "", curiousMode) } : request)
    },
  }
}
