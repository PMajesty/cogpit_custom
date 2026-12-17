import { ContextWindowControl } from "./ContextWindowControl"
import type { ReactNode } from "react"
import { GitBranch, RefreshCw, Settings2, X, Zap } from "lucide-react"
import { cn, type ModelOption } from "@/lib/utils"
import type { PermissionMode } from "@/lib/permissions"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Field, FieldLabel } from "@/components/ui/field"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet"
import { friendlyModelName } from "./modelOptions"
import { getPermissionModeOptions, type PermissionModeOption } from "./permissionOptions"
import type { CommonSettingsControlProps } from "./types"
import { capabilitiesFor } from "@/lib/agents"

interface MobileControlProps {
  label: string
  children: ReactNode
  wide?: boolean
}

function MobileControl({ label, children, wide = false }: MobileControlProps) {
  return (
    <Field
      className={cn(
        "min-w-0 gap-1 py-1",
        wide && "col-span-2",
      )}
    >
      <FieldLabel className="text-xs text-muted-foreground">
        {label}
      </FieldLabel>
      <div className="min-w-0 [&>button]:w-full [&>button]:justify-between">
        {children}
      </div>
    </Field>
  )
}

interface MobileSelectControlProps {
  label: string
  ariaLabel: string
  value: string
  options: ReadonlyArray<{ value: string; label: string; menuLabel?: string }>
  onChange: (value: string) => void
}

function MobileSelectControl({
  label,
  ariaLabel,
  value,
  options,
  onChange,
}: MobileSelectControlProps) {
  return (
    <MobileControl label={label}>
      <Select
        items={options}
        value={value}
        onValueChange={(nextValue) => {
          if (nextValue !== null) onChange(nextValue)
        }}
      >
        <SelectTrigger
          aria-label={ariaLabel}
          className="h-10 w-full"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.menuLabel ?? option.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </MobileControl>
  )
}

function MobileModelControls({
  contextWindowTokens,
  onContextWindowTokensChange,
  agentKind,
  selectedModel,
  onModelChange,
  modelOptions,
  modelListTools,
  selectedEffort,
  onEffortChange,
  effortOptions,
  fastTier,
  serviceTier,
  serviceTiers,
  onServiceTierChange,
  subagentTier,
  onSubagentTierChange,
  fastModeEnabled,
  onFastModeEnabledChange,
  permissionMode,
  permissionOptions,
  onPermissionModeChange,
  changeAndApply,
}: CommonSettingsControlProps & { permissionOptions: readonly PermissionModeOption[] }) {
  return (
    <section aria-labelledby="mobile-model-controls" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id="mobile-model-controls" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Model and behavior
        </h3>
        {capabilitiesFor(agentKind).configurableContextWindow && onContextWindowTokensChange && (
          <ContextWindowControl value={contextWindowTokens ?? null} onChange={onContextWindowTokensChange} />
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <MobileSelectControl
          label="Model"
          ariaLabel="Model"
          value={selectedModel}
          options={modelOptions}
          onChange={onModelChange}
        />
        {modelListTools && <div className="col-span-2">{modelListTools}</div>}

        {effortOptions.length > 0 && (
          <MobileSelectControl
            label="Reasoning"
            ariaLabel="Reasoning effort"
            value={selectedEffort}
            options={effortOptions}
            onChange={onEffortChange}
          />
        )}

        {onServiceTierChange && !!serviceTiers?.length && (
          <MobileSelectControl label="Speed" ariaLabel="Response speed"
            value={serviceTier ?? (fastModeEnabled ? fastTier?.value ?? "" : "")}
            options={[{ value: "", label: "Standard" }, ...serviceTiers.filter(tier => tier.value)]}
            onChange={tier => changeAndApply(() => onServiceTierChange(tier))} />
        )}
        {onSubagentTierChange && !!serviceTiers?.length && (
          <MobileSelectControl label="Subagents" ariaLabel="Subagent speed"
            value={subagentTier ?? ""}
            options={[{ value: "", label: "Inherit" }, { value: "default", label: "Standard" }, ...serviceTiers.filter(tier => tier.value && tier.value !== "default")]}
            onChange={onSubagentTierChange} />
        )}
        {!onServiceTierChange && fastTier && onFastModeEnabledChange && (
          <MobileControl label="Speed">
            <Button
              type="button"
              variant={fastModeEnabled ? "secondary" : "ghost"}
              aria-pressed={!!fastModeEnabled}
              onClick={() => changeAndApply(() => onFastModeEnabledChange(!fastModeEnabled))}
              title={fastTier.description}
              className="h-10 justify-start"
            >
              <Zap data-icon="inline-start" className={cn(fastModeEnabled && "fill-current")} />
              {fastModeEnabled ? "Fast" : "Standard"}
            </Button>
          </MobileControl>
        )}

        {onPermissionModeChange && permissionMode && (
          <MobileSelectControl
            label="Access"
            ariaLabel="Access policy"
            value={permissionMode}
            options={permissionOptions}
            onChange={(value) => onPermissionModeChange(value as PermissionMode)}
          />
        )}
      </div>
    </section>
  )
}

function MobileAdvancedControls({
  agentKind,
  isNewSession,
  worktreeEnabled,
  onWorktreeEnabledChange,
  ultracodeEnabled,
  onUltracodeEnabledChange,
  mcpServers,
  selectedMcpServers,
  onToggleMcpServer,
  onRefreshMcpServers,
  mcpLoading,
  onMcpAuth,
  changeAndApply,
}: CommonSettingsControlProps) {
  const { worktrees: showWorktree, ultracode: showUltracode } = capabilitiesFor(agentKind)
  const showMcp = Boolean(
    onToggleMcpServer &&
    onRefreshMcpServers &&
    onMcpAuth &&
    (mcpLoading || (mcpServers && mcpServers.length > 0)),
  )
  const showAdvanced = Boolean(
    (showWorktree && isNewSession && onWorktreeEnabledChange) ||
    (showUltracode && onUltracodeEnabledChange) ||
    showMcp,
  )
  const selectedNames = new Set(selectedMcpServers ?? [])

  if (!showAdvanced) return null

  return (
    <section aria-labelledby="mobile-advanced-controls" className="flex flex-col gap-2">
      <h3 id="mobile-advanced-controls" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Advanced
      </h3>
      <div className="grid grid-cols-2 gap-2">
        {showWorktree && isNewSession && onWorktreeEnabledChange && (
          <MobileControl label="Isolation">
            <Button
              type="button"
              variant={worktreeEnabled ? "secondary" : "ghost"}
              aria-pressed={!!worktreeEnabled}
              onClick={() => onWorktreeEnabledChange(!worktreeEnabled)}
              className="h-10 justify-start"
            >
              <GitBranch data-icon="inline-start" />
              Worktree
            </Button>
          </MobileControl>
        )}

        {showUltracode && onUltracodeEnabledChange && (
          <MobileControl label="Workflow">
            <Button
              type="button"
              variant={ultracodeEnabled ? "secondary" : "ghost"}
              aria-pressed={!!ultracodeEnabled}
              onClick={() => changeAndApply(() => onUltracodeEnabledChange(!ultracodeEnabled))}
              className="h-10 justify-start"
            >
              <Zap data-icon="inline-start" className={cn(ultracodeEnabled && "fill-current")} />
              Ultracode
            </Button>
          </MobileControl>
        )}

        {showMcp && onToggleMcpServer && onRefreshMcpServers && onMcpAuth && (
          <MobileControl label="Tool integrations" wide>
            <div className="flex flex-col gap-1">
              <Button
                type="button"
                variant="ghost"
                onClick={onRefreshMcpServers}
                className="min-h-10 justify-start"
              >
                <RefreshCw data-icon="inline-start" className={cn(mcpLoading && "animate-spin")} />
                Refresh MCP status
              </Button>
              {(mcpServers ?? []).map((server) => {
                const selected = selectedNames.has(server.name)
                const connected = server.status === "connected"
                return (
                  <Button
                    key={server.name}
                    type="button"
                    variant="ghost"
                    aria-pressed={connected ? selected : undefined}
                    onClick={() => connected
                      ? changeAndApply(() => onToggleMcpServer(server.name))
                      : onMcpAuth(server.name)}
                    className="min-h-10 justify-start text-left"
                  >
                    <span className={cn(
                      "size-2 shrink-0 rounded-full",
                      connected && selected
                        ? "bg-success"
                        : connected ? "bg-muted-foreground" : "bg-warning",
                    )} />
                    <span className="min-w-0 flex-1 truncate">{server.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {connected ? (selected ? "On" : "Off") : "Connect"}
                    </span>
                  </Button>
                )
              })}
            </div>
          </MobileControl>
        )}
      </div>
    </section>
  )
}

interface MobileChatInputSettingsProps extends CommonSettingsControlProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  catalogOptions: readonly ModelOption[]
  mobileExtra?: ReactNode
}

export function MobileChatInputSettings({
  open,
  onOpenChange,
  catalogOptions,
  mobileExtra,
  ...controls
}: MobileChatInputSettingsProps) {
  const {
    agentKind, autoModeAvailable, permissionMode, onPermissionModeChange, changeAndApply,
    selectedModel, resolvedDefaultName, effortOptions, selectedEffort, isNewSession, connection,
  } = controls
  const permissionOptions = getPermissionModeOptions(agentKind, autoModeAvailable)
  const permission = permissionOptions.find((option) => option.value === permissionMode)
  const modelName = selectedModel ? friendlyModelName(selectedModel, catalogOptions) : resolvedDefaultName
  const chipLabel = permission?.chipLabel ?? (!isNewSession && connection ? modelName : undefined)
  const summary = [
    modelName,
    effortOptions.find((option) => option.value === selectedEffort)?.label,
    permission?.label,
  ].filter(Boolean).join(" · ")

  const changeMobilePermission = (nextMode: PermissionMode) => {
    if (onPermissionModeChange) {
      changeAndApply(() => onPermissionModeChange(nextMode))
    }
  }

  return (
    <>
      {connection}
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetTrigger
          render={(
            <Button
              type="button"
              variant="ghost"
              size={chipLabel ? "xs" : "icon"}
              className="ml-0.5 min-w-0 shrink rounded-full text-muted-foreground"
              aria-label="Session controls"
              aria-description={summary}
              title={summary || "Session controls"}
            />
          )}
        >
          <Settings2 />
          {chipLabel && <span className="truncate">{chipLabel}</span>}
        </SheetTrigger>
        <SheetContent
          side="bottom"
          className="max-h-[82dvh] overflow-hidden rounded-t-2xl pb-[env(safe-area-inset-bottom)]"
          showCloseButton={false}
        >
          <SheetHeader className="gap-1 px-4 pb-3 pt-4">
            <SheetTitle>Session controls</SheetTitle>
            <SheetDescription className="truncate text-xs">{summary}</SheetDescription>
            <SheetClose
              render={(
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-lg"
                  className="absolute right-2 top-2"
                  aria-label="Close session controls"
                />
              )}
            >
              <X />
            </SheetClose>
          </SheetHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
            <MobileModelControls
              {...controls}
              permissionOptions={permissionOptions}
              onPermissionModeChange={changeMobilePermission}
            />
            <MobileAdvancedControls {...controls} />

            {mobileExtra && (
              <section aria-labelledby="mobile-goal-controls" className="flex flex-col gap-2 pt-1">
                <Separator className="mb-3" />
                <h3 id="mobile-goal-controls" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Automation
                </h3>
                <div className="[&>*]:mx-0 [&>*]:mb-0 [&_button]:min-h-10">{mobileExtra}</div>
              </section>
            )}

            {!isNewSession && (
              <p className="text-xs text-muted-foreground">
                {capabilitiesFor(agentKind).settingsApply === "live"
                  ? "Changes apply live."
                  : "Changes apply on the next turn."}
              </p>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
