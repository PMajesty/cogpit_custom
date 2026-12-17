import { app } from "electron"
import { existsSync, readFileSync } from "node:fs"
import { configureAgentEnvironment, type LauncherSettings } from "../server/agents/desktopLaunch"
import { dirname, join } from "node:path"
import { spawn } from "node:child_process"

export function configureDesktopStartup(): void {
  if (process.platform !== "win32" || !app.isPackaged || !process.env.LOCALAPPDATA) return
  const support = join(process.env.LOCALAPPDATA, "Cogpit")
  const config = join(support, "desktop-launch.json")
  if (!existsSync(config)) return
  try {
    const settings: LauncherSettings = JSON.parse(readFileSync(config, "utf8"))
    configureAgentEnvironment(settings, process.env)
    app.commandLine.appendSwitch("force-renderer-accessibility")
    app.commandLine.appendSwitch("proxy-server", settings.proxy)
    app.commandLine.appendSwitch("proxy-bypass-list", settings.bypass)
    app.once("will-quit", () => {
      try {
        const update = join(support, "pending-update")
        const pending = JSON.parse(readFileSync(join(update, "pending.json"), "utf8"))
        const appliedFile = join(update, "applied.json")
        if (existsSync(appliedFile) && JSON.parse(readFileSync(appliedFile, "utf8")).sha256 === pending.sha256) return
        const helper = join(support, "Apply-After-Exit.ps1")
        if (!existsSync(helper)) return
        const powershell = join(process.env.SystemRoot || "C:/Windows", "System32/WindowsPowerShell/v1.0/powershell.exe")
        const child = spawn(powershell, ["-NoProfile", "-WindowStyle", "Hidden", "-ExecutionPolicy", "Bypass", "-File", helper,
          "-AppDirectory", dirname(process.execPath)], { detached: true, stdio: "ignore", windowsHide: true })
        child.on("error", err => console.error("[main] Could not start pending update:", err))
        child.unref()
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error("[main] Pending update:", error)
      }
    })
  } catch (error) { console.error("[main] Desktop startup settings:", error) }
}

