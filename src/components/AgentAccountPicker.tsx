import { useState, type ComponentType } from "react"
import { useConnectionPreferences, useNewChatModel } from "@/lib/agents/preferredAccount"
import { Cable, Star } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { descriptorFor, type AgentKind } from "@/lib/agents"
import { connectionLabel, useProviderAccounts } from "@/lib/agents/providerAccounts"
import { getEffortOptions } from "@/lib/utils"
import { fallbackModelsFor } from "@/lib/agents/models"
import { friendlyModelName, useProviderOptions } from "./ChatInput/settings/modelOptions"
import { PickerChip, PickerList, PickerOption } from "./ChatInput/settings/PickerShell"

type ConnectionOption = {
  key: string
  agent: AgentKind
  id: string
  title: string
  description: string
  Icon?: ComponentType<{ className?: string }>
  disabled: boolean
}

// Preview saved choices without starting a CLI or fetching every account's catalog.
function ConnectionRow({ option, badge, favorite, preview }: {
  option: ConnectionOption
  badge?: string
  favorite: boolean
  preview: boolean
}) {
  const { model, effort } = useNewChatModel(option.agent, option.id)
  const fallback = fallbackModelsFor(option.agent)
  const modelLabel = model ? friendlyModelName(model, fallback) : "Default"
  const level = getEffortOptions(option.agent, fallback, model).find(item => item.value === effort)?.label ?? effort
  const summary = preview && !option.disabled && (model || effort)
    ? [modelLabel, level].filter(Boolean).join(" · ")
    : option.description
  const description = [badge, favorite && "Favorite", summary].filter(Boolean).join(" · ")
  return <PickerOption value={option.key} disabled={option.disabled} title={option.title} description={description} icon={option.Icon} />
}

export interface ConnectionPickerState {
  open: boolean
  onOpenChange: (open: boolean) => void
  nativeAccount?: { kind: AgentKind; instanceId: string; switchAccount: (id: string, label: string) => void }
}

export function AgentAccountPicker({ kind, instanceId, onChange, canChangeAgent, disabled, projectPath, isNewSession, picker }: {
  picker?: ConnectionPickerState
  kind: AgentKind
  instanceId: string
  onChange?: (agent: AgentKind, instanceId: string, label: string) => void
  canChangeAgent?: boolean
  disabled?: boolean
  projectPath?: string | null
  isNewSession: boolean
}) {
  const [localOpen, setLocalOpen] = useState(false)
  const open = picker?.open ?? localOpen
  const setOpen = picker?.onOpenChange ?? setLocalOpen
  const [query, setQuery] = useState("")
  const report = useProviderAccounts(instanceId !== "default" || open)
  const agents = useProviderOptions(kind)
  const accounts = report?.listing?.instances ?? []
  const selected = accounts.find(account => account.id === instanceId && account.agent === kind)
  const unavailable = instanceId !== "default" && report?.listing && (!selected || selected.retired)
  const label = connectionLabel(kind, instanceId, selected)
  const prefix = instanceId === "default" ? "" : `${descriptorFor(kind).displayName} · `
  const source = !isNewSession && picker?.nativeAccount
  const nativeProfile = (id: string) => id === "default" || accounts.some(account =>
    source && account.agent === source.kind && account.id === id && !account.retired && !account.provider)
  const native = source && nativeProfile(source.instanceId) ? source : null
  const awaitingProfile = source && source.instanceId !== "default" && !report?.listing
  const current = `${kind}:${instanceId}`
  const { favorites, defaultConnection, lastConnection, rememberConnection, toggleFavorite, setProjectDefault } = useConnectionPreferences(projectPath)
  const isDefault = defaultConnection?.kind === kind && defaultConnection.id === instanceId
  const preferred = defaultConnection ?? lastConnection
  const preferredKey = preferred && `${preferred.kind}:${preferred.id}`
  const allowed = (agent: AgentKind) => canChangeAgent || kind === agent
  const options = [
    ...agents.filter(option => allowed(option.value)).map(option => ({
      key: `${option.value}:default`, agent: option.value, id: "default", title: connectionLabel(option.value, "default"),
      disabled: !isNewSession && (!option.installed || Boolean(awaitingProfile && option.value === source.kind)), description: option.installed ? "Existing CLI sign-in" : "CLI not installed", Icon: option.Icon,
    })),
    ...accounts.filter(account => !account.retired && allowed(account.agent)).map(account => ({
      key: `${account.agent}:${account.id}`, agent: account.agent, id: account.id, title: connectionLabel(account.agent, account.id, account),
      disabled: false, description: account.provider ? "Configured API connection" : "Named CLI profile", Icon: agents.find(option => option.value === account.agent)?.Icon,
    })),
  ].sort((a, b) => Number(favorites.includes(b.key)) - Number(favorites.includes(a.key)) || Number(b.key === current) - Number(a.key === current) || Number(b.agent === kind) - Number(a.agent === kind))
  const activeAgent = agents.find(option => option.value === kind)
  const installPage = activeAgent?.installed === false ? descriptorFor(kind).cli.install?.page : undefined
  const visible = options.filter(option => `${option.title} ${option.description}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  return (
    <Popover open={open} onOpenChange={next => { setOpen(next); if (!next) setQuery("") }}>
      <PopoverTrigger render={onChange
        ? <PickerChip disabled={disabled} aria-label={`Connection: ${label}`} title={label} className="min-w-0 max-w-48 shrink" />
        : <Button variant="ghost" size="xs" aria-label={`Current connection: ${label}`} title={label} className="max-w-48 text-muted-foreground" />}>
        <Cable data-icon="inline-start" aria-hidden className="hidden sm:block" />
        <span className="truncate"><span className="hidden sm:inline">{prefix}</span>{label.slice(prefix.length)}{unavailable && " · Unavailable"}</span>
      </PopoverTrigger>
      <PopoverContent side={isNewSession ? "bottom" : "top"} align="start" className="w-80 max-w-[calc(100vw-1.5rem)] space-y-2 p-2" aria-label={onChange ? "Choose connection" : "Current connection"}>
        <div className="px-1 text-xs text-muted-foreground">{!onChange ? "This chat’s current connection." : isNewSession
          ? "New chats reuse your last connection unless the project has a default. Each connection remembers its model and reasoning."
          : native ? `Switch ${descriptorFor(native.kind).displayName} accounts immediately. Both profiles share this chat, including attachments, tool output and future replies. Other providers receive recent text on your next message.`
          : "Switch on your next message. Only recent chat text follows you. Previous attachments and tool output stay here."}</div>
        {onChange ? <>
          {unavailable && <p role="status" className="px-1 text-xs text-destructive">This connection is no longer available. Choose another before sending.</p>}
          <Input aria-label="Search connections" placeholder="Find agent or provider…" value={query} onChange={event => setQuery(event.target.value)} />
          <PickerList value={current} aria-label="Connections" className="max-h-60 overflow-y-auto" onValueChange={value => {
            const next = options.find(option => option.key === value)
            if (!next || next.disabled || next.key === current) return
            if (native && next.agent === native.kind && nativeProfile(next.id)) native.switchAccount(next.id, next.title)
            else onChange(next.agent, next.id, next.title)
            if (isNewSession) rememberConnection(next.key)
            setOpen(false)
            setQuery("")
          }}>
            {visible.map(option => (
              <ConnectionRow key={option.key} option={option} preview={isNewSession} favorite={favorites.includes(option.key)}
                badge={option.key === preferredKey && isNewSession ? (defaultConnection ? "Project default" : "Last used") : undefined} />
            ))}
          </PickerList>
          <div className="flex flex-wrap gap-1 border-t pt-1">
            <Button type="button" variant="ghost" size="xs" aria-pressed={favorites.includes(current)} onClick={() => toggleFavorite(current)}><Star data-icon="inline-start" />{favorites.includes(current) ? "Remove favorite" : "Favorite current"}</Button>
            {isNewSession && projectPath && <Button type="button" variant="ghost" size="xs" disabled={Boolean(unavailable && !isDefault)} onClick={() => setProjectDefault(current)}>{isDefault ? "Clear project default" : "Make project default"}</Button>}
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
