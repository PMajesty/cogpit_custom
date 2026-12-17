import { curiosityLevel, curiosityPrompt, type CuriosityLevel } from "../../shared/curiousMode"
import { readSessionConfig, sessionConfigKey, updateSessionConfig } from "../lib/sessionConfigStore"
import { isThreadLoaded } from "./codexLoadedThreads"

interface PreferenceClient {
  call<T = unknown>(method: string, params: Record<string, unknown>): Promise<T>
  getActiveTurnId(id: string): string | undefined
}

const writes = new Map<string, Promise<void>>()

function inOrder(id: string, operation: () => Promise<void>): Promise<void> {
  const prior = writes.get(id) ?? Promise.resolve()
  const next = prior.catch(() => {}).then(operation)
  writes.set(id, next)
  return next.finally(() => { if (writes.get(id) === next) writes.delete(id) })
}

function inject(client: Pick<PreferenceClient, "call">, id: string, level: CuriosityLevel) {
  return client.call("thread/inject_items", { threadId: id, items: [{
    type: "message", role: "developer", content: [{
      type: "input_text", text: "User-selected chat preference, replacing any previous curiosity setting. Follow the user's current request if it differs.\n\n" + curiosityPrompt(level),
    }],
  }] })
}

export function setCuriousPreference(client: PreferenceClient, id: string, level: CuriosityLevel, loaded = false) {
  return inOrder(id, async () => {
    const key = sessionConfigKey(id)
    if (!loaded && !client.getActiveTurnId(id) && !await isThreadLoaded(client, id)) {
      // Resuming a cold thread could also wake its active Goal.
      await updateSessionConfig(key, () => ({ curiousMode: level, curiousModePending: true }))
      return
    }
    await inject(client, id, level)
    await updateSessionConfig(key, () => ({ curiousMode: level, curiousModePending: null }))
  })
}

export function applyPendingPreference(client: Pick<PreferenceClient, "call">, id: string) {
  return inOrder(id, async () => {
    const key = sessionConfigKey(id)
    const config = await readSessionConfig(key)
    const level = curiosityLevel(config.curiousMode)
    if (!config.curiousModePending || !level) return
    await inject(client, id, level)
    await updateSessionConfig(key, () => ({ curiousModePending: null }))
  })
}

export function restoreCompactedPreference(client: Pick<PreferenceClient, "call">, id: string) {
  return inOrder(id, async () => {
    const { curiousMode } = await readSessionConfig(sessionConfigKey(id))
    const level = curiosityLevel(curiousMode)
    if (level) await inject(client, id, level)
  })
}
