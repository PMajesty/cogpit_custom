import { useId, type ReactNode } from "react"
import { useLocalStorage } from "@/hooks/useLocalStorage"
import { useReportFeature } from "@/hooks/useReportFeature"
import { panelFeature } from "@/lib/telemetry"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable"
import type {
  RegisteredWorkspacePanel,
  WorkspacePanelContext,
} from "@/plugin-api"
import {
  BuiltInPanelServicesProvider,
  type BuiltInPanelServices,
} from "./BuiltInPanelServices"
import {
  WorkspaceActivityBar,
  WorkspacePanelHost,
  type WorkspaceActivityAction,
} from "./WorkspaceActivityBar"

interface DesktopWorkspacePanelsProps {
  children: ReactNode
  panels: readonly RegisteredWorkspacePanel[]
  context: WorkspacePanelContext
  activePanel: RegisteredWorkspacePanel | null
  services: BuiltInPanelServices
  onClosePanel: () => void
  onTogglePanel: (panelId: string) => void
  actions?: readonly WorkspaceActivityAction[]
  railFooter?: ReactNode
}

function mainPanelDefaultSize(panelSize?: string): string {
  const match = panelSize?.match(/^(\d+(?:\.\d+)?)%$/)
  if (!match) return "64%"
  const percentage = Number(match[1])
  return percentage > 0 && percentage < 100 ? `${100 - percentage}%` : "64%"
}

export function DesktopWorkspacePanels({
  children,
  panels,
  context,
  activePanel,
  services,
  onClosePanel,
  onTogglePanel,
  actions,
  railFooter,
}: DesktopWorkspacePanelsProps) {
  const [savedWidth, setSavedWidth] = useLocalStorage<number | null>("workspace-tools-width-percent", null)
  const conversationId = useId()
  const toolsId = useId()
  const open = activePanel !== null
  // A collapsed drawer is a different resizer layout but the same mounted
  // React host. The open layout can recover its width and its editor buffer.
  const drawerId = open ? toolsId : toolsId + "-closed"
  const width = typeof savedWidth === "number" && savedWidth > 0 && savedWidth < 100 ? savedWidth : null
  const restored = width === null ? undefined : { [conversationId]: 100 - width, [toolsId]: width }
  const preferredWidth = width === null ? activePanel?.defaultSize ?? "36%" : `${width}%`
  useReportFeature(panelFeature(activePanel?.id), activePanel !== null)
  return (
    <>
      <ResizablePanelGroup
        orientation="horizontal" className="min-h-0 min-w-0 w-auto flex-1"
        defaultLayout={open ? restored : { [conversationId]: 100, [drawerId]: 0 }}
        onLayoutChanged={(layout, { isUserInteraction }) => {
          if (isUserInteraction && layout[toolsId] > 0) setSavedWidth(layout[toolsId])
        }}
      >
        <ResizablePanel
          id={conversationId}
          defaultSize={activePanel
            ? mainPanelDefaultSize(activePanel.defaultSize)
            : "100%"}
          minSize="320px"
        >
          {children}
        </ResizablePanel>

        {activePanel && <ResizableHandle withHandle />}
        <ResizablePanel
          id={drawerId}
          defaultSize={open ? preferredWidth : "0%"}
          minSize={open ? activePanel.minSize ?? "300px" : "0%"}
          maxSize={open ? activePanel.maxSize ?? "70%" : "0%"}
          disabled={!open}
        >
          <BuiltInPanelServicesProvider value={services}>
            <div hidden={!open} className="h-full min-h-0 bg-canvas pt-(--window-caption-height)">
              <WorkspacePanelHost
                panels={panels}
                context={context}
                activePanelId={activePanel?.id ?? null}
                onClosePanel={onClosePanel}
              />
            </div>
          </BuiltInPanelServicesProvider>
        </ResizablePanel>
      </ResizablePanelGroup>

      <WorkspaceActivityBar
        panels={panels}
        context={context}
        activePanelId={activePanel?.id ?? null}
        onTogglePanel={onTogglePanel}
        actions={actions}
        footer={railFooter}
      />
    </>
  )
}
