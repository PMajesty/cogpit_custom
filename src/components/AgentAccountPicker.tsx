import { Users } from "lucide-react"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { AgentKind } from "@/lib/agents"
import { useProviderAccounts } from "@/lib/agents/providerAccounts"

export function AgentAccountPicker({ kind, instanceId, onChange, disabled, label: controlLabel = "Agent account" }: {
  kind: AgentKind
  instanceId: string
  onChange: (instanceId: string) => void
  label?: string
  disabled?: boolean
}) {
  const state = useProviderAccounts(true)
  const accounts = state?.listing?.instances ?? []
  const choices = accounts.filter((account) => account.agent === kind && !account.retired)
  if (!choices.length && instanceId === "default") return null
  const selected = choices.find((account) => account.id === instanceId)
  const label = instanceId === "default" ? "CLI login" : selected?.label ?? (state?.listing || state?.error ? "Unavailable account" : "Loading account…")
  return (
    <Select value={instanceId} onValueChange={(id) => id && onChange(id)} disabled={disabled}>
      <SelectTrigger size="sm" aria-label={controlLabel} title={`${controlLabel}: ${label}`} className="max-w-44">
        <Users className="size-3.5 shrink-0" />
        <SelectValue className="truncate">{label}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end"><SelectGroup>
        <SelectItem value="default">CLI login</SelectItem>
        {choices.map((account) => <SelectItem key={account.id} value={account.id}>{account.label}</SelectItem>)}
      </SelectGroup></SelectContent>
    </Select>
  )
}
