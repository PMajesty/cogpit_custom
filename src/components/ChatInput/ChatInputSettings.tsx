import { AgentAccountPicker, type ConnectionPickerState } from "@/components/AgentAccountPicker"
import { QCodeMenu } from "@/components/QCodeMenu"
import { ProviderSelection } from "./settings/ProviderSelection"
import { memo, useCallback, useState, type ReactNode } from "react"
import { useProviderAccounts } from "@/lib/agents/providerAccounts"
import { sessionModelFor } from "@/lib/agents/models"
import { useModelCapabilities } from "@/hooks/useModelCapabilities"
import { DEFAULT_AGENT_KIND, type AgentKind } from "@/lib/agents"
import { DesktopChatInputSettings } from "./settings/DesktopChatInputSettings"
import { useFullAccessConfirmation } from "./settings/FullAccessConfirm"
import { MobileChatInputSettings } from "./settings/MobileChatInputSettings"
import { friendlyModelName, resolveDefaultModelName } from "./settings/modelOptions"
import { useQCodeModelShortlist } from "@/lib/agents/useQCodeModelShortlist"
import type { CommonSettingsControlProps, SessionSettingInputs, SettingOption } from "./settings/types"

export interface ChatInputSettingsProps extends SessionSettingInputs {
  agentKind?: AgentKind
  instanceId?: string
  compactSessionId?: string
  connectionPicker?: ConnectionPickerState
  onProviderChange?: (agent: AgentKind, instanceId: string) => void
  onSwitchConnection?: (agent: AgentKind, instanceId: string, label: string) => void
  canChangeAgent?: boolean
  connectionDisabled?: boolean
  projectPath?: string | null
  showConnection?: boolean
  onApplySettings?: () => Promise<void>
  /** Model of the active session, used to resolve the "Default" label. */
  activeModelId?: string
  /** Additional mobile-only controls rendered inside the settings sheet. */
  mobileExtra?: ReactNode
  /** Additional desktop-only controls appended to the settings row. */
  trailingExtra?: ReactNode
  /** Renders the compact mobile trigger and bottom sheet. */
  mobile?: boolean
}

const effortLabels: Record<string,string> = { low:"Низкая",medium:"Средняя",high:"Высокая",xhigh:"Очень высокая",max:"Максимальная",ultra:"Ультра",persistent:"Persistent",minimal:"Минимальная",none:"Без рассуждений" }

export const ChatInputSettings = memo(function ChatInputSettings({
  agentKind = DEFAULT_AGENT_KIND,
  instanceId,
  onProviderChange,
  connectionPicker,
  onSwitchConnection,
  compactSessionId,
  canChangeAgent,
  connectionDisabled,
  projectPath,
  showConnection = true,
  selectedModel,
  onModelChange,
  selectedEffort,
  onEffortChange,
  isNewSession,
  onApplySettings,
  activeModelId,
  onPermissionModeChange,
  mobileExtra,
  trailingExtra,
  mobile = false,
  ...inputs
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

  const sessionModelId = sessionModelFor(agentKind, activeModelId, catalogOptions)
  // What "Default" means right now: the active session's model when there is
  // one, otherwise whatever the catalog says its default resolves to. Both
  // come straight from the provider CLI — never a hardcoded model name.
  const resolvedDefaultName = sessionModelId
    ? friendlyModelName(sessionModelId, catalogOptions)
    : resolveDefaultModelName(catalogOptions)
  const modelOptions: readonly SettingOption[] = catalogOptions.map((option) => {
    const description = [option.description, option.availabilityMessage].filter(Boolean).join(" · ") || undefined
    return option.value === ""
      ? { ...option, description, label: resolvedDefaultName, menuLabel: option.label }
      : { ...option, description }
  })
  const report = useProviderAccounts(Boolean(instanceId && instanceId !== "default"))
  const account = report?.listing?.instances.find(entry => entry.id === instanceId && entry.agent === agentKind)
  const qcode = account?.provider === "qcode"
  const shortlist = useQCodeModelShortlist(qcode ? instanceId : undefined, modelOptions, selectedModel)
  const changeProvider = onProviderChange && ((agent: AgentKind, id: string) => onProviderChange(agent, id))
  const selection = { compactSessionId, limits: account?.modelLimits?.[selectedModel || sessionModelId || ""] }
  const connection = showConnection ? <AgentAccountPicker kind={agentKind} instanceId={instanceId ?? "default"}
    picker={connectionPicker} onChange={isNewSession ? changeProvider : onSwitchConnection} canChangeAgent={canChangeAgent}
    disabled={connectionDisabled} projectPath={projectPath} isNewSession={isNewSession} /> : null
  const controls: CommonSettingsControlProps = {
    ...inputs,
    agentKind,
    connection: connection && account?.localQCode && !account.retired && report?.listing?.administer
      ? <>{connection}<QCodeMenu key={account.id} instanceId={account.id} compact /></>
      : connection,
    isNewSession,
    selectedModel,
    resolvedDefaultName,
    modelOptions: shortlist.options,
    modelListTools: shortlist.controls,
    onModelChange: handleModelChange,
    selectedEffort: normalizeEffort(selectedEffort),
    effortOptions: window.qcodeDesktop ? effortOptions.map(option => ({ ...option, label: effortLabels[option.value] ?? (option.value ? option.label : "Авто") })) : effortOptions,
    onEffortChange: handleEffortChange,
    fastTier,
    serviceTiers,
    autoModeAvailable,
    onPermissionModeChange: fullAccess.change,
    changeAndApply,
  }

  return (
    <ProviderSelection.Provider value={selection}>
      {mobile ? (
        <MobileChatInputSettings
          {...controls}
          open={mobileOpen}
          onOpenChange={setMobileOpen}
          catalogOptions={catalogOptions}
          mobileExtra={mobileExtra}
        />
      ) : (
        <DesktopChatInputSettings {...controls} trailingExtra={trailingExtra} />
      )}
      {fullAccess.dialog}
    </ProviderSelection.Provider>
  )
})
