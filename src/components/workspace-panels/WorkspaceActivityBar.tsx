import { useEffect, useState, type ReactNode } from "react"
import { BUILT_IN_WORKSPACE_PANEL_IDS as panelIds } from "@/plugins/builtInPanelIds"
import type { LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import type {
  RegisteredWorkspacePanel,
  WorkspacePanelContext,
} from "@/plugin-api"

interface WorkspaceActivityBarProps {
  panels: readonly RegisteredWorkspacePanel[]
  context: WorkspacePanelContext
  activePanelId: string | null
  onTogglePanel: (panelId: string) => void
  actions?: readonly WorkspaceActivityAction[]
  /** Pinned to the rail's bottom: what belongs to the app rather than a panel. */
  footer?: ReactNode
}

export interface WorkspaceActivityAction {
  id: string
  title: string
  icon: LucideIcon
  active: boolean
  onSelect: () => void
}

const railLabels: Readonly<Record<string, string>> = {
  "mission-control": "Home",
  [panelIds.projectFiles]: "Files",
  [panelIds.fileChanges]: "Changes",
  [panelIds.automations]: "Schedule",
  [panelIds.sessionInfo]: "Details",
}

function ActivityBarButton({
  title,
  label,
  icon: Icon,
  active,
  onClick,
  children,
}: {
  title: string
  label: string
  icon: LucideIcon
  active: boolean
  onClick: () => void
  children?: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={(
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={title}
            aria-pressed={active}
            onClick={onClick}
            className={cn(
              "workspace-rail-tile relative rounded-md",
              active
                ? "bg-accent text-accent-foreground before:absolute before:inset-y-2 before:-left-0.5 before:w-0.5 before:rounded-full before:bg-info"
                : "text-muted-foreground hover:text-foreground",
            )}
          />
        )}
      >
        <span className="relative">
          <Icon className="size-[18px]" aria-hidden />
          {children}
        </span>
        <span className="line-clamp-2 max-w-full whitespace-normal wrap-anywhere">{label}</span>
      </TooltipTrigger>
      <TooltipContent side="left">{title}</TooltipContent>
    </Tooltip>
  )
}

export function availableWorkspacePanels(
  panels: readonly RegisteredWorkspacePanel[],
  context: WorkspacePanelContext,
): RegisteredWorkspacePanel[] {
  return panels.filter((panel) => panel.when?.(context) ?? true)
}

export function WorkspaceActivityBar({
  panels,
  context,
  activePanelId,
  onTogglePanel,
  actions = [],
  footer,
}: WorkspaceActivityBarProps) {
  const available = availableWorkspacePanels(panels, context).filter(
    panel => panel.pluginId !== "cogpit.clickup" && panel.pluginId !== "cogpit.vercel",
  )
  if (available.length === 0 && actions.length === 0 && !footer) return null

  return (
    <aside
      aria-label="Workspace panels"
      className="window-caption-rail relative flex w-[3.75rem] shrink-0 flex-col pt-[calc(var(--window-caption-height)+4px)] text-sidebar-foreground"
    >
      <div className="workspace-rail-scroll flex min-h-0 flex-1 flex-col items-center gap-0.5 overflow-x-hidden overflow-y-auto overscroll-contain pb-1">
        {actions.map((action) => (
          <ActivityBarButton
            key={action.id}
            title={action.title}
            label={railLabels[action.id] ?? action.title}
            icon={action.icon}
            active={action.active}
            onClick={action.onSelect}
          />
        ))}

        {actions.length > 0 && available.length > 0 && (
          <div aria-hidden className="my-0.5 h-px w-5 bg-sidebar-border" />
        )}

        {available.map((panel) => {
          const active = panel.id === activePanelId
          const badge = panel.badge?.(context)
          const Indicator = panel.indicator
          return (
            <ActivityBarButton
              key={panel.id}
              title={panel.title}
              label={railLabels[panel.id] ?? panel.title}
              icon={panel.icon}
              active={active}
              onClick={() => onTogglePanel(panel.id)}
            >
              {Indicator ? (
                <Indicator {...panel.indicatorProps} context={context} active={active} />
              ) : badge !== null && badge !== undefined && (
                <Badge className="absolute -right-1 -top-1 min-w-4 px-1 text-[9px]" variant="secondary">
                  {badge}
                </Badge>
              )}
            </ActivityBarButton>
          )
        })}
      </div>
      {footer && (
        <div className="flex shrink-0 flex-col items-center gap-0.5 border-t border-sidebar-border py-[5px] text-muted-foreground">{footer}</div>
      )}
    </aside>
  )
}

interface WorkspacePanelHostProps {
  panels: readonly RegisteredWorkspacePanel[]
  context: WorkspacePanelContext
  activePanelId: string | null
  onClosePanel: () => void
  active?: boolean
}

export function WorkspacePanelHost({
  panels,
  context,
  activePanelId,
  onClosePanel,
  active: hostActive = true,
}: WorkspacePanelHostProps) {
  const [visited, setVisited] = useState(() => new Set(activePanelId ? [activePanelId] : []))

  useEffect(() => {
    if (!activePanelId) return
    setVisited((current) => {
      if (current.has(activePanelId)) return current
      const next = new Set(current)
      next.add(activePanelId)
      return next
    })
  }, [activePanelId])

  return (
    <div className="relative h-full min-h-0 overflow-hidden bg-canvas">
      {panels.map((panel) => {
        const selected = panel.id === activePanelId
        const active = selected && hostActive
        if (!selected && (!panel.keepAlive || !visited.has(panel.id))) return null
        const Panel = panel.component
        return (
          <div
            key={panel.id}
            className={cn("absolute inset-0 min-h-0", !active && "hidden")}
            aria-hidden={!active}
          >
            <Panel
              {...panel.componentProps}
              context={context}
              active={active}
              closePanel={onClosePanel}
            />
          </div>
        )
      })}
    </div>
  )
}
