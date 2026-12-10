import { useState } from "react"
import { useConnectionPreferences } from "@/lib/agents/preferredAccount"
import { Cable, Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { descriptorFor, type AgentKind } from "@/lib/agents"
import { connectionLabel, useProviderAccounts } from "@/lib/agents/providerAccounts"
import { useProviderOptions } from "./ChatInput/settings/modelOptions"
import { PickerChip, PickerList, PickerOption } from "./ChatInput/settings/PickerShell"

export function AgentAccountPicker({ kind, instanceId, onChange, canChangeAgent, disabled, projectPath, isNewSession }: {
  kind: AgentKind
  instanceId: string
  onChange?: (agent: AgentKind, instanceId: string) => void
  canChangeAgent?: boolean
  disabled?: boolean
  projectPath?: string | null
  isNewSession: boolean
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const report = useProviderAccounts(instanceId !== "default" || open)
  const agents = useProviderOptions(kind)
  const accounts = report?.listing?.instances ?? []
  const selected = accounts.find(account => account.id === instanceId && account.agent === kind)
  const unavailable = instanceId !== "default" && report?.listing && (!selected || selected.retired)
  const label = connectionLabel(kind, instanceId, selected)
  const current = `${kind}:${instanceId}`
  const { favorites, defaultConnection, toggleFavorite, setProjectDefault } = useConnectionPreferences(projectPath)
  const isDefault = defaultConnection?.kind === kind && defaultConnection.id === instanceId
  const allowed = (agent: AgentKind) => canChangeAgent || kind === agent
  const options = [
    ...agents.filter(option => allowed(option.value)).map(option => ({
      key: `${option.value}:default`, agent: option.value, id: "default", title: connectionLabel(option.value, "default"),
      description: option.installed ? "Existing CLI sign-in" : "CLI not installed", Icon: option.Icon,
    })),
    ...accounts.filter(account => !account.retired && allowed(account.agent)).map(account => ({
      key: `${account.agent}:${account.id}`, agent: account.agent, id: account.id, title: connectionLabel(account.agent, account.id, account),
      description: account.provider ? "Configured API connection" : "Named CLI profile", Icon: agents.find(option => option.value === account.agent)?.Icon,
    })),
  ].sort((a, b) => Number(favorites.includes(b.key)) - Number(favorites.includes(a.key)) || Number(b.key === current) - Number(a.key === current) || Number(b.agent === kind) - Number(a.agent === kind))
  const activeAgent = agents.find(option => option.value === kind)
  const installPage = activeAgent?.installed === false ? descriptorFor(kind).cli.install?.page : undefined
  const visible = options.filter(option => `${option.title} ${option.description}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  return (
    <Popover open={open} onOpenChange={next => { setOpen(next); if (!next) setQuery("") }}>
      <PopoverTrigger render={onChange
        ? <PickerChip disabled={disabled} aria-label={`Connection: ${label}`} title={label} className="max-w-48" />
        : <Button variant="ghost" size="xs" aria-label={`Current connection: ${label}`} title={label} className="max-w-48 text-muted-foreground" />}>
        <Cable data-icon="inline-start" aria-hidden /> <span className="truncate">{label}{unavailable && " · Unavailable"}</span>
      </PopoverTrigger>
      <PopoverContent side={isNewSession ? "bottom" : "top"} align="start" className="w-80 max-w-[calc(100vw-1.5rem)] space-y-2 p-2" aria-label={onChange ? "Choose connection" : "Current connection"}>
        <div className="px-1 text-xs text-muted-foreground">{onChange ? "Applies to this new chat only. Changing it resets the model and effort to the new connection’s defaults." : "This live session keeps its connection. Use Transfer task to continue elsewhere."}</div>
        {onChange ? <>
          {unavailable && <p role="status" className="px-1 text-xs text-destructive">This connection is no longer available. Choose another before sending.</p>}
          <Input aria-label="Search connections" placeholder="Find agent or provider…" value={query} onChange={event => setQuery(event.target.value)} />
          <PickerList value={current} aria-label="Connections" className="max-h-60 overflow-y-auto" onValueChange={value => {
            const next = options.find(option => option.key === value)
            if (!next || next.key === current) return
            onChange(next.agent, next.id)
            setOpen(false)
            setQuery("")
          }}>
            {visible.map(option => <PickerOption key={option.key} value={option.key} title={option.title} description={`${favorites.includes(option.key) ? "Favorite · " : ""}${option.description}`} icon={option.Icon} />)}
          </PickerList>
          <div className="flex flex-wrap gap-1 border-t pt-1">
            <Button type="button" variant="ghost" size="xs" aria-pressed={favorites.includes(current)} onClick={() => toggleFavorite(current)}><Star data-icon="inline-start" />{favorites.includes(current) ? "Remove favorite" : "Favorite current"}</Button>
            {projectPath && <Button type="button" variant="ghost" size="xs" disabled={Boolean(unavailable && !isDefault)} onClick={() => setProjectDefault(current)}>{isDefault ? "Clear project default" : "Make project default"}</Button>}
          </div>
          {installPage && <a href={installPage} target="_blank" rel="noopener noreferrer" className="inline-block px-1 text-xs text-info hover:underline">How to install</a>}
          {report?.error ? <p role="status" className="px-1 text-xs text-destructive">Could not load named connections.</p>
            : !report && <p role="status" className="px-1 text-xs text-muted-foreground">Loading named connections…</p>}
          {report?.listing && visible.length === 0 && <p role="status" className="px-1 text-xs text-muted-foreground">No matching connections.</p>}
        </> : <p className="px-1 text-sm font-medium">{label}{selected?.retired && " · Retired"}</p>}
      </PopoverContent>
    </Popover>
  )
}
