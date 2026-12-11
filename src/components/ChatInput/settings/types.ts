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

export interface CommonSettingsControlProps {
  agentKind: AgentKind
  selectedModel: string
  resolvedDefaultName: string
  modelOptions: readonly SettingOption[]
  modelListTools?: ReactNode
  onModelChange: (model: string) => void
  /** Already clamped to one of `effortOptions`, or "" when the model offers none. */
  selectedEffort: string
  effortOptions: readonly SettingOption[]
  onEffortChange: (effort: string) => void
  serviceTiers?: readonly ServiceTierOption[]
  fastTier?: ServiceTierOption
  contextWindowTokens?: number | null
  onContextWindowTokensChange?: (tokens: number | null) => void
  serviceTier?: string
  onServiceTierChange?: (tier: string) => void
  fastModeEnabled?: boolean
  onFastModeEnabledChange?: (enabled: boolean) => void
  isNewSession: boolean
  worktreeEnabled?: boolean
  onWorktreeEnabledChange?: (enabled: boolean) => void
  ultracodeEnabled?: boolean
  onUltracodeEnabledChange?: (enabled: boolean) => void
  autoModeAvailable: boolean
  permissionMode?: PermissionMode
  onPermissionModeChange?: (mode: PermissionMode) => void
  mcpServers?: McpServer[]
  selectedMcpServers?: string[]
  onToggleMcpServer?: (name: string) => void
  onSetMcpServers?: (names: string[]) => void
  onRefreshMcpServers?: () => void
  mcpLoading?: boolean
  onMcpAuth?: (serverName: string) => void
  changeAndApply: (apply: () => void) => void
}
