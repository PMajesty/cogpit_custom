import { useEffect, useState } from "react"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import { authFetch } from "@/lib/auth"
import { deviceScopedKey } from "@/lib/device"
import { readError } from "@/lib/httpJson"
import type { ProviderInstance } from "../../../shared/contracts/orchestration"
import type { SignInState } from "../../../shared/contracts/agentCheck"

export type ProviderAccount = Pick<ProviderInstance, "id" | "agent" | "label" | "retired"> & {
  provider?: "refuseless"
  setupCommand?: string
  signedIn?: SignInState
}

export interface UsageAccountSelection {
  agentKind: ProviderAccount["agent"]
  instanceId: string
  onChange?: (instanceId: string) => void
}

interface AccountListing {
  instances: ProviderAccount[]
  administer: boolean
}

const changed = new EventTarget()

export async function updateProviderAccounts(action: { action: "create"; agent: ProviderAccount["agent"]; label: string } | { action: "remove" | "restore"; instanceId: string }): Promise<void> {
  const scope = deviceScopedKey("agent-accounts")
  const response = await authFetch("/api/provider-instances", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(action),
  })
  if (!response.ok) throw new Error(await readError(response, "Could not update agent accounts"))
  changed.dispatchEvent(new Event(scope))
}

export function useProviderAccounts(active: boolean, signInCheck?: number) {
  const scope = useDeviceScopedKey("agent-accounts")
  const [state, setState] = useState<{ scope: string; listing?: AccountListing; error?: string }>()
  useEffect(() => {
    if (!active) return
    let request: AbortController | undefined
    async function load() {
      request?.abort()
      const controller = request = new AbortController()
      try {
        const path = signInCheck === undefined ? "/api/provider-instances" : "/api/provider-instances?checkSignIn=1"
        const response = await authFetch(path, { signal: controller.signal })
        if (!response.ok) throw new Error(await readError(response, "Could not load agent accounts"))
        const listing = await response.json() as AccountListing
        if (!controller.signal.aborted) setState({ scope, listing })
      } catch (error) {
        if (!controller.signal.aborted) setState({ scope, error: error instanceof Error ? error.message : "Could not load agent accounts" })
      }
    }
    void load()
    changed.addEventListener(scope, load)
    return () => {
      request?.abort()
      changed.removeEventListener(scope, load)
    }
  }, [scope, active, signInCheck])
  return state?.scope === scope ? state : undefined
}
