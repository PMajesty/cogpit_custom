import { createContext, useContext } from "react"
import { Infinity as InfinityIcon } from "lucide-react"
import { descriptorFor, type AgentKind } from "@/lib/agents"
import { useProviderAccounts } from "@/lib/agents/providerAccounts"
import { useProviderOptions } from "./modelOptions"

export const ProviderSelection = createContext<{
  compactSessionId?: string
  instanceId?: string
  change?: (agent: AgentKind, instanceId: string) => void
}>({})

function RefuselessIcon({ className }: { className?: string }) {
  return <InfinityIcon aria-hidden className={className} style={{ color: "var(--color-rose-500)" }} />
}

export function useProviderChoices(kind: AgentKind, changeAgent?: (kind: AgentKind) => void) {
  const { instanceId, change } = useContext(ProviderSelection)
  const base = useProviderOptions(kind)
  const accounts = useProviderAccounts(true)?.listing?.instances ?? []
  const gateways = accounts.filter(account => account.provider === "refuseless" && !account.retired)
  const selected = gateways.find(account => account.id === instanceId)
  const options = [
    ...base.map(option => ({ ...option, description: undefined as string | undefined, locked: !changeAgent && (option.value !== kind || !!selected) })),
    ...gateways.map(account => ({
      value: account.id,
      label: "Refuseless",
      description: account.label === "Refuseless ∞" ? `${descriptorFor(account.agent).displayName} harness` : account.label,
      installed: true,
      Icon: RefuselessIcon,
      locked: !change && account.id !== instanceId,
    })),
  ]
  function choose(value: string) {
    const gateway = gateways.find(account => account.id === value)
    if (gateway) change?.(gateway.agent, gateway.id)
    else if (selected && value === selected.agent) change?.(selected.agent, "default")
    else if (base.some(option => option.value === value)) changeAgent?.(value as AgentKind)
  }
  return { options, value: selected?.id ?? kind, choose, gateway: !!selected }
}
