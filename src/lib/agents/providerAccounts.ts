import { useEffect, useState } from "react"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import { descriptorFor } from "@/lib/agents"
import { isQCodeDesktop } from "./models"
import { authFetch } from "@/lib/auth"
import { deviceScopedKey } from "@/lib/device"
import { readError } from "@/lib/httpJson"
import type { ModelContextLimits, ProviderInstance } from "../../../shared/contracts/orchestration"
import type { SignInState } from "../../../shared/contracts/agentCheck"

export type ProviderAccount = Pick<ProviderInstance, "id" | "agent" | "label" | "retired"> & {
  provider?: "refuseless" | "qcode"
  teamHost?: string
  localQCode?: boolean
  modelLimits?: Record<string, ModelContextLimits>
  setupCommand?: string
  signedIn?: SignInState
}

export interface UsageAccountSelection {
  agentKind: ProviderAccount["agent"]
  instanceId: string
}

export function connectionLabel(kind: ProviderAccount["agent"], id: string, account?: ProviderAccount): string {
  const agent = descriptorFor(kind).displayName
  const provider = account?.provider === "qcode" ? "QCode" : account?.provider === "refuseless" ? "Refuseless" : null
  if (isQCodeDesktop(kind, id)) return `${agent} · qCode`
  if (id === "default") return `${agent} · ${descriptorFor(kind).cli.loginProvider ?? "CLI sign-in"}`
  if (!account) return `${agent} · Named connection`
  if (!provider) return `${agent} · ${account.label}`
  return `${agent} · ${provider}${account.label === provider ? "" : ` / ${account.label}`}`
}

interface AccountListing {
  instances: ProviderAccount[]
  administer: boolean
}

const changed = new EventTarget()

export async function updateProviderAccounts(action: { action: "create"; agent: ProviderAccount["agent"]; label: string; qcodeTeam?: { host: string; key: string } } | { action: "remove" | "restore"; instanceId: string }): Promise<void> {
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
