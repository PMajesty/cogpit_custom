import { CURIOUS_OFF, CURIOUS_PROMPT } from "../../shared/curiousMode"
import { readSessionConfig, sessionConfigKey, updateSessionConfig } from "../lib/sessionConfigStore"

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

function inject(client: Pick<PreferenceClient, "call">, id: string, enabled: boolean) {
  return client.call("thread/inject_items", { threadId: id, items: [{
    type: "message", role: "developer", content: [{
      type: "input_text", text: "User-selected chat preference. Follow the user's current request if it differs.\n\n" + (enabled ? CURIOUS_PROMPT : CURIOUS_OFF),
    }],
  }] })
}

export function setCuriousPreference(client: PreferenceClient, id: string, enabled: boolean, loaded = false) {
  return inOrder(id, async () => {
    const key = sessionConfigKey(id)
    if (!loaded && !client.getActiveTurnId(id)) {
      let cursor: string | null = null
      let found = false
      do {
        const page: { data: string[]; nextCursor?: string | null } = await client.call("thread/loaded/list", { cursor })
        found = page.data.includes(id)
        cursor = page.nextCursor ?? null
      } while (!found && cursor)
      if (!found) {
        // Resuming a cold thread could also wake its active Goal.
        await updateSessionConfig(key, () => ({ curiousMode: enabled, curiousModePending: true }))
        return
      }
    }
    await inject(client, id, enabled)
    await updateSessionConfig(key, () => ({ curiousMode: enabled, curiousModePending: null }))
  })
}

export function applyPendingPreference(client: Pick<PreferenceClient, "call">, id: string) {
  return inOrder(id, async () => {
    const key = sessionConfigKey(id)
    const config = await readSessionConfig(key)
    if (!config.curiousModePending || typeof config.curiousMode !== "boolean") return
    await inject(client, id, config.curiousMode)
    await updateSessionConfig(key, () => ({ curiousModePending: null }))
  })
}

export function restoreCompactedPreference(client: Pick<PreferenceClient, "call">, id: string) {
  return inOrder(id, async () => {
    const { curiousMode } = await readSessionConfig(sessionConfigKey(id))
    if (typeof curiousMode === "boolean") await inject(client, id, curiousMode)
  })
}
