import type { ReactNode } from "react"
import type { PermissionMode } from "@/lib/permissions"
import type { AgentKind } from "@/lib/agents"
import type { ServiceTierOption } from "@/lib/utils"
import type { McpServer } from "../../../../shared/contracts/projectTools"

export interface SettingOption {
  value: string
  label: string
  /** Shown in the picker list only (e.g. "Default (recommended)"). */
  menuLabel?: string
  description?: string
}

/** Editable values and callbacks shared by both composer layouts. */
export interface SessionSettingInputs {
  selectedModel: string
  onModelChange: (model: string) => void
  selectedEffort: string
  onEffortChange: (effort: string) => void
  contextWindowTokens?: number | null
  onContextWindowTokensChange?: (tokens: number | null) => void
  serviceTier?: string
  subagentTier?: string
  onSubagentTierChange?: (tier: string) => void
  onServiceTierChange?: (tier: string) => void
  fastModeEnabled?: boolean
  onFastModeEnabledChange?: (enabled: boolean) => void
  isNewSession: boolean
  worktreeEnabled?: boolean
  onWorktreeEnabledChange?: (enabled: boolean) => void
  /** Ultracode toggle state (standing workflow orchestration, at any effort) */
  ultracodeEnabled?: boolean
  /** Available when both the session and selected model support ultracode. */
  onUltracodeEnabledChange?: (enabled: boolean) => void
  /** MCP servers available for this project */
  mcpServers?: McpServer[]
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
}

export interface CommonSettingsControlProps extends SessionSettingInputs {
  agentKind: AgentKind
  resolvedDefaultName: string
  modelOptions: readonly SettingOption[]
  modelListTools?: ReactNode
  effortOptions: readonly SettingOption[]
  serviceTiers?: readonly ServiceTierOption[]
  fastTier?: ServiceTierOption
  autoModeAvailable: boolean
  changeAndApply: (apply: () => void) => void
  connection?: ReactNode
}
