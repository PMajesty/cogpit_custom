import { useSimpleMode } from "@/lib/simpleMode"
import { useLayoutEffect, useRef, type ReactNode } from "react"
import { GitBranch } from "lucide-react"
import { McpPicker } from "./McpPicker"
import { SpeedPicker } from "./SpeedPicker"
import { ContextWindowControl } from "./ContextWindowControl"
import { ModelPicker } from "./ModelPicker"
import { PermissionPicker } from "./PermissionPicker"
import { QUIET_CHIPS } from "./PickerShell"
import type { CommonSettingsControlProps } from "./types"
import { Button } from "@/components/ui/button"
import { ContextMeter, sessionContextUsage } from "@/components/header-shared"
import { useOpenSession, useSessionControlsOptional } from "@/contexts/SessionContext"
import { capabilitiesFor } from "@/lib/agents"
import { simpleModelName } from "@/lib/agents/models"
import { cn } from "@/lib/utils"

interface DesktopChatInputSettingsProps extends CommonSettingsControlProps {
  /** Additional desktop-only controls appended after the built-in chips. */
  trailingExtra?: ReactNode
}

/**
 * The composer's bottom row: session controls on the left; the context left
 * and the model picker beside Send. Before a session starts the controls carry their labels, since
 * choosing them is the task; once it runs they recede to icons.
 */
export function DesktopChatInputSettings({
  agentKind,
  selectedModel,
  resolvedDefaultName,
  modelOptions,
  modelListTools,
  onModelChange,
  selectedEffort,
  effortOptions,
  onEffortChange,
  contextWindowTokens,
  onContextWindowTokensChange,
  fastTier,
  serviceTier,
  serviceTiers,
  onServiceTierChange,
  subagentTier,
  onSubagentTierChange,
  fastModeEnabled,
  onFastModeEnabledChange,
  isNewSession,
  worktreeEnabled,
  onWorktreeEnabledChange,
  ultracodeEnabled,
  onUltracodeEnabledChange,
  autoModeAvailable,
  permissionMode,
  onPermissionModeChange,
  mcpServers,
  selectedMcpServers,
  onToggleMcpServer,
  onSetMcpServers,
  onRefreshMcpServers,
  mcpLoading,
  onMcpAuth,
  changeAndApply,
  trailingExtra,
  connection,
}: DesktopChatInputSettingsProps) {
  const { worktrees: showWorktree, configurableContextWindow } = capabilitiesFor(agentKind)
  const dirName = useSessionControlsOptional()?.sessionSource?.dirName
  const contextUsage = useOpenSession((session) => session ? sessionContextUsage(session, dirName) : null)

  const toolbarRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current
    if (!toolbar?.closest(".desktop-composer")) return
    const fit = () => {
      // Try the most descriptive presentation first. Flex wrapping remains the
      // fallback when even the icon buttons need more than the available width.
      const controls = Array.from(toolbar.querySelectorAll<HTMLElement>("button, [role=combobox]"))
      for (const density of ["full", "tight", "compact", "icons"]) {
        toolbar.dataset.density = density
        if (density === "icons") break
        const rects = controls.map(control => control.getBoundingClientRect()).filter(rect => rect.height)
        const centers = rects.map(rect => rect.top + rect.height / 2)
        if (!centers.length || Math.max(...centers) - Math.min(...centers) < 3) break
      }
    }
    fit()
    const resize = new ResizeObserver(fit)
    resize.observe(toolbar)
    const changes = new MutationObserver(fit)
    changes.observe(toolbar, { childList: true, characterData: true, subtree: true })
    return () => { resize.disconnect(); changes.disconnect() }
  }, [])

  const simple = useSimpleMode()
  if (simple) {
    const select = "h-8 max-w-full rounded-lg border bg-background px-2 text-sm text-foreground"
    return <div className="flex min-w-0 flex-wrap items-end gap-2">
      {onPermissionModeChange && permissionMode && <div className="grid gap-1 text-xs text-muted-foreground">
        Доступ
        <PermissionPicker agentKind={agentKind} mode={permissionMode} onChange={(mode) => changeAndApply(() => onPermissionModeChange(mode))} isNewSession={isNewSession} />
      </div>}
      <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">Модель
        <select className={select} value={selectedModel} onChange={event=>onModelChange(event.target.value)}>
          {modelOptions.map(option=><option key={option.value} value={option.value}>{simpleModelName(option.value)}</option>)}
        </select>
      </label>
      {!!effortOptions.length && <label className="grid gap-1 text-xs text-muted-foreground">Глубина рассуждений
        <select className={select} value={selectedEffort} onChange={event=>onEffortChange(event.target.value)}>
          {effortOptions.map(option=><option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>}
    </div>
  }
  return (
    <div ref={toolbarRef} className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-1" role="group" aria-label="Session settings">
      <div
        data-quiet={isNewSession ? undefined : ""}
        className={cn(QUIET_CHIPS, "flex min-w-0 max-w-full flex-auto flex-wrap items-center gap-1 data-quiet:gap-0 data-quiet:text-muted-foreground")}
      >
        {onPermissionModeChange && permissionMode && (
          <PermissionPicker
            agentKind={agentKind}
            mode={permissionMode}
            onChange={(mode) => changeAndApply(() => onPermissionModeChange(mode))}
            autoAvailable={autoModeAvailable}
            isNewSession={isNewSession}
          />
        )}

        {showWorktree && isNewSession && onWorktreeEnabledChange && (
          <Button
            type="button"
            variant={worktreeEnabled ? "secondary" : "ghost"}
            size="xs"
            data-composer-action=""
            aria-label="Worktree"
            title="Worktree"
            aria-pressed={!!worktreeEnabled}
            onClick={() => onWorktreeEnabledChange(!worktreeEnabled)}
          >
            <GitBranch data-icon="inline-start" />
            <span>Worktree</span>
          </Button>
        )}

        {onToggleMcpServer && onRefreshMcpServers && onMcpAuth &&
         (mcpLoading || (mcpServers && mcpServers.length > 0)) && (
          <McpPicker
            servers={mcpServers ?? []}
            selected={selectedMcpServers ?? []}
            onToggle={(name) => changeAndApply(() => onToggleMcpServer(name))}
            onSetSelection={onSetMcpServers
              ? (names) => changeAndApply(() => onSetMcpServers(names))
              : undefined}
            onRefresh={onRefreshMcpServers}
            loading={mcpLoading ?? false}
            onAuth={onMcpAuth}
            isNewSession={isNewSession}
          />
        )}
        {trailingExtra}
      </div>

      <div className="ml-auto flex min-h-8 min-w-0 max-w-full flex-wrap items-center justify-end gap-1">
        <ContextMeter usage={contextUsage} />

        {configurableContextWindow && onContextWindowTokensChange && (
          <ContextWindowControl value={contextWindowTokens ?? null} onChange={onContextWindowTokensChange} isNewSession={isNewSession} />
        )}

        {(onServiceTierChange || onSubagentTierChange) && !!serviceTiers?.length && (
          <SpeedPicker value={serviceTier ?? (fastModeEnabled ? fastTier?.value ?? "" : "")} options={serviceTiers}
            subagentTier={subagentTier} onSubagentTierChange={onSubagentTierChange}
            onChange={onServiceTierChange && (tier => changeAndApply(() => onServiceTierChange(tier)))} isNewSession={isNewSession} />
        )}

        {connection}
        <ModelPicker
          agentKind={agentKind}
          selectedModel={selectedModel}
          resolvedDefaultName={resolvedDefaultName}
          modelOptions={modelOptions}
          modelListTools={modelListTools}
          onModelChange={onModelChange}
          selectedEffort={selectedEffort}
          effortOptions={effortOptions}
          onEffortChange={onEffortChange}
          fastTier={onServiceTierChange ? undefined : fastTier}
          hideFastMode={!!onServiceTierChange}
          fastModeEnabled={fastModeEnabled}
          onFastModeEnabledChange={onFastModeEnabledChange
            ? (enabled) => changeAndApply(() => onFastModeEnabledChange(enabled))
            : undefined}
          ultracodeEnabled={ultracodeEnabled}
          onUltracodeEnabledChange={onUltracodeEnabledChange
            ? (enabled) => changeAndApply(() => onUltracodeEnabledChange(enabled))
            : undefined}
          isNewSession={isNewSession}
        />
      </div>
    </div>
  )
}
