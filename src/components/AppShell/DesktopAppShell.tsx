import { useState } from "react"
import { SimpleMode } from "@/lib/simpleMode"
import { SimpleWorkspace } from "./SimpleWorkspace"
import { DesktopOverlays } from "./DesktopOverlays"
import { DesktopWorkspace } from "./DesktopWorkspace"
import type { DesktopAppShellProps } from "./desktopTypes"

/** Desktop-only application composition: workspace and global overlays. */
export function DesktopAppShell({
  navigation,
  sessionView,
  project,
  chrome,
}: DesktopAppShellProps) {
  const [simple,setSimple] = useState(() => !!window.qcodeDesktop && localStorage.getItem("qcode-mode") !== "advanced")
  function toggle() {
    localStorage.setItem("qcode-mode",simple ? "advanced" : "simple")
    setSimple(!simple)
  }
  if (simple) return <SimpleMode.Provider value>
    <div className="flex h-dvh flex-col bg-canvas text-foreground">
      <SimpleWorkspace navigation={navigation} sessionView={sessionView} advanced={toggle} />
      {chrome.undoDialog}
    </div>
  </SimpleMode.Provider>
  return (
    <div className="flex h-dvh flex-col bg-canvas text-foreground">
      {window.qcodeDesktop && <div className="flex h-9 shrink-0 items-center gap-4 border-b px-4 text-xs [-webkit-app-region:drag]">
        <button className="hover:underline [-webkit-app-region:no-drag]" onClick={toggle}>Простой режим</button>
        <button className="hover:underline [-webkit-app-region:no-drag]" onClick={window.qcodeDesktop.settings}>Ключ и прокси</button>
      </div>}
      {chrome.backgroundServers}

      <DesktopWorkspace
        navigation={navigation}
        sessionView={sessionView}
        project={project}
        chrome={chrome}
      />

      <DesktopOverlays
        navigation={navigation}
        project={project}
        chrome={chrome}
      />
    </div>
  )
}
