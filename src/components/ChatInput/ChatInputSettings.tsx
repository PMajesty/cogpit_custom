import { AgentAccountPicker } from "@/components/AgentAccountPicker"
import { ProviderSelection } from "./settings/ProviderSelection"
import { memo, useCallback, useState, type ReactNode } from "react"
import { useProviderAccounts } from "@/lib/agents/providerAccounts"
import { useModelCapabilities } from "@/hooks/useModelCapabilities"
import { DEFAULT_AGENT_KIND, type AgentKind } from "@/lib/agents"
import type { PermissionMode } from "@/lib/permissions"
import { DesktopChatInputSettings } from "./settings/DesktopChatInputSettings"
import { useFullAccessConfirmation } from "./settings/FullAccessConfirm"
import { MobileChatInputSettings } from "./settings/MobileChatInputSettings"
import { friendlyModelName, resolveDefaultModelName } from "./settings/modelOptions"
import { useQCodeModelShortlist } from "./settings/useQCodeModelShortlist"
import type { CommonSettingsControlProps, SettingOption } from "./settings/types"

export interface ChatInputSettingsProps {
  agentKind?: AgentKind
  instanceId?: string
  compactSessionId?: string
  onProviderChange?: (agent: AgentKind, instanceId: string) => void
  canChangeAgent?: boolean
  connectionDisabled?: boolean
  projectPath?: string | null
  showConnection?: boolean
  selectedModel: string
  onModelChange: (model: string) => void
  selectedEffort: string
  onEffortChange: (effort: string) => void
  contextWindowTokens?: number | null
  onContextWindowTokensChange?: (tokens: number | null) => void
  serviceTier?: string
  onServiceTierChange?: (tier: string) => void
  fastModeEnabled?: boolean
  onFastModeEnabledChange?: (enabled: boolean) => void
  isNewSession: boolean
  worktreeEnabled?: boolean
  onWorktreeEnabledChange?: (enabled: boolean) => void
  /** Ultracode toggle state (standing workflow orchestration, at any effort) */
  ultracodeEnabled?: boolean
  /** Provided only when ultracode is available (Claude + new session + capable model) */
  onUltracodeEnabledChange?: (enabled: boolean) => void
  onApplySettings?: () => Promise<void>
  /** Model ID from the active session (e.g. "claude-opus-4-6"), used to resolve "Default" label */
  activeModelId?: string
  /** MCP servers available for this project */
  mcpServers?: Array<{ name: string; status: "connected" | "needs_auth" | "error" }>
  /** Currently selected MCP server names */
  selectedMcpServers?: string[]
  /** Toggle an MCP server on/off */
  onToggleMcpServer?: (name: string) => void
  /** Replace the whole MCP selection, for the picker's All/None actions */
  onSetMcpServers?: (names: string[]) => void
  /** Refresh MCP server status */
  onRefreshMcpServers?: () => void
  /** Loading MCP status */
  mcpLoading?: boolean
  /** Called when a needs-auth server is clicked */
  onMcpAuth?: (serverName: string) => void
  /** Current permission mode */
  permissionMode?: PermissionMode
  /** Called when permission mode changes */
  onPermissionModeChange?: (mode: PermissionMode) => void
  /** Additional mobile-only controls rendered inside the settings sheet. */
  mobileExtra?: ReactNode
  /** Additional desktop-only controls appended to the settings row. */
  trailingExtra?: ReactNode
  /** Renders the compact mobile trigger and bottom sheet. */
  mobile?: boolean
}

export const ChatInputSettings = memo(function ChatInputSettings({
  agentKind = DEFAULT_AGENT_KIND,
  instanceId,
  onProviderChange,
  compactSessionId,
  canChangeAgent,
  connectionDisabled,
  projectPath,
  showConnection = true,
  selectedModel,
  onModelChange,
  selectedEffort,
  onEffortChange,
  contextWindowTokens,
  onContextWindowTokensChange,
  serviceTier,
  onServiceTierChange,
  fastModeEnabled,
  onFastModeEnabledChange,
  isNewSession,
  worktreeEnabled,
  onWorktreeEnabledChange,
  ultracodeEnabled,
  onUltracodeEnabledChange,
  onApplySettings,
  activeModelId,
  mcpServers,
  selectedMcpServers,
  onToggleMcpServer,
  onSetMcpServers,
  onRefreshMcpServers,
  mcpLoading,
  onMcpAuth,
  permissionMode,
  onPermissionModeChange,
  mobileExtra,
  trailingExtra,
  mobile = false,
}: ChatInputSettingsProps) {
  const [mobileOpen, setMobileOpen] = useState(false)

  /** Apply a setting change and auto-apply to the active session if applicable. */
  const changeAndApply = useCallback((apply: () => void) => {
    apply()
    if (!isNewSession && onApplySettings) {
      setTimeout(() => onApplySettings(), 0)
    }
  }, [isNewSession, onApplySettings])
  const fullAccess = useFullAccessConfirmation(onPermissionModeChange, changeAndApply)

  const handleModelChange = useCallback(
    (model: string) => changeAndApply(() => onModelChange(model)),
    [onModelChange, changeAndApply],
  )

  const handleEffortChange = useCallback(
    (effort: string) => changeAndApply(() => onEffortChange(effort)),
    [onEffortChange, changeAndApply],
  )

  const {
    options: catalogOptions,
    effortOptions,
    fastTier,
    serviceTiers,
    autoPermissionMode: autoModeAvailable,
    normalizeEffort,
  } = useModelCapabilities(agentKind, selectedModel, instanceId)

  // Named providers can serve models from any family through the same CLI.
  const activeModelIsCodex = activeModelId?.toLowerCase().startsWith("gpt-") ?? false
  const activeModelMatchesProvider = catalogOptions.some(option => option.value === activeModelId)
    || agentKind === "copilot"
    || activeModelIsCodex === (agentKind === "codex")
  const sessionModelId = activeModelId && activeModelMatchesProvider
    ? activeModelId
    : undefined
  // What "Default" means right now: the active session's model when there is
  // one, otherwise whatever the catalog says its default resolves to. Both
  // come straight from the provider CLI вЂ” never a hardcoded model name.
  const resolvedDefaultName = sessionModelId
    ? friendlyModelName(sessionModelId, catalogOptions)
    : resolveDefaultModelName(catalogOptions)
  const modelOptions: readonly SettingOption[] = catalogOptions.map((option) => {
    const description = [option.description, option.availabilityMessage].filter(Boolean).join(" В· ") || undefined
    return option.value === ""
      ? { ...option, description, label: resolvedDefaultName, menuLabel: option.label }
      : { ...option, description }
  })
  const report = useProviderAccounts(Boolean(instanceId && instanceId !== "default"))
  const qcode = report?.listing?.instances.some(account => account.id === instanceId && account.agent === agentKind && account.provider === "qcode") ?? false
  const shortlist = useQCodeModelShortlist(qcode ? instanceId : undefined, modelOptions, selectedModel)
  const commonSettingsProps: CommonSettingsControlProps = {
    agentKind,
    selectedModel,
    resolvedDefaultName,
    modelOptions: shortlist.options,
    modelListTools: shortlist.controls,
    onModelChange: handleModelChange,
    selectedEffort: normalizeEffort(selectedEffort),
    effortOptions,
    onEffortChange: handleEffortChange,
    contextWindowTokens,
    onContextWindowTokensChange,
    fastTier,
    serviceTier,
    onServiceTierChange,
    serviceTiers,
    fastModeEnabled,
    onFastModeEnabledChange,
    isNewSession,
    worktreeEnabled,
    onWorktreeEnabledChange,
    ultracodeEnabled,
    onUltracodeEnabledChange,
    autoModeAvailable,
    permissionMode,
    onPermissionModeChange: fullAccess.change,
    mcpServers,
    selectedMcpServers,
    onToggleMcpServer,
    onSetMcpServers,
    onRefreshMcpServers,
    mcpLoading,
    onMcpAuth,
    changeAndApply,
  }

  const changeProvider = onProviderChange ? (agent: AgentKind, next: string) => {
    onProviderChange(agent, next)
    onModelChange("")
    onEffortChange("")
  } : undefined
  const selection = { compactSessionId }
  const connection = showConnection ? <AgentAccountPicker kind={agentKind} instanceId={instanceId ?? "default"}
    onChange={isNewSession ? changeProvider : undefined} canChangeAgent={canChangeAgent}
    disabled={connectionDisabled} projectPath={projectPath} isNewSession={isNewSession} /> : null
  if (mobile) {
    return (
      <ProviderSelection.Provider value={selection}>
        <MobileChatInputSettings
          {...commonSettingsProps}
          open={mobileOpen}
          onOpenChange={setMobileOpen}
          catalogOptions={catalogOptions}
          mobileExtra={mobileExtra}
          connection={connection}
        />
        {fullAccess.dialog}
      </ProviderSelection.Provider>
    )
  }

  return (
    <ProviderSelection.Provider value={selection}>
      <DesktopChatInputSettings {...commonSettingsProps} trailingExtra={trailingExtra} connection={connection} />
      {fullAccess.dialog}
    </ProviderSelection.Provider>
  )
})
