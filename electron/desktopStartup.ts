import { app } from "electron"
import { createHash } from "node:crypto"
import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, join } from "node:path"
import { spawn } from "node:child_process"

interface RuntimeFile {
  path: string
  size: number
  utcTicks: string
}
interface LauncherSettings {
  proxy: string
  bypass: string
  noProxy: string
  codexHome: string
  imagePython: string
  bin: string
  transport: {
    stock: RuntimeFile
    local: RuntimeFile
    manifest: string
    version: string
    checksums: Record<string, string>
    adapter: string
  }
}

function matchesRuntime(file: RuntimeFile): boolean {
  const stat = statSync(file.path, { bigint: true })
  return stat.size === BigInt(file.size) && stat.mtimeNs / 100n + 116444736000000000n === BigInt(file.utcTicks)
}

function verifiedAdapter(transport: LauncherSettings["transport"]): boolean {
  try {
    return JSON.parse(readFileSync(transport.manifest, "utf8")).version === transport.version &&
      matchesRuntime(transport.stock) && matchesRuntime(transport.local) &&
      Object.entries(transport.checksums).every(([file, digest]) =>
        createHash("sha256").update(readFileSync(file)).digest("hex") === digest)
  } catch { return false }
}

export function configureDesktopStartup(): void {
  if (process.platform !== "win32" || !app.isPackaged || !process.env.LOCALAPPDATA) return
  const support = join(process.env.LOCALAPPDATA, "Cogpit")
  const config = join(support, "desktop-launch.json")
  if (!existsSync(config)) return
  try {
    const settings: LauncherSettings = JSON.parse(readFileSync(config, "utf8"))
    Object.assign(process.env, {
      HTTP_PROXY: settings.proxy, HTTPS_PROXY: settings.proxy, ALL_PROXY: settings.proxy,
      NO_PROXY: settings.noProxy, CODEX_HOME: settings.codexHome, COGPIT_CODEX_SIDEBAR: "1",
      COGPIT_IMAGE_PYTHON: settings.imagePython,
    })
    delete process.env.CODEX_APP_TOOLS_PIPE_PATH
    delete process.env.COGPIT_PROVIDER_EXECUTABLE
    const paths = [settings.bin]
    delete process.env.COGPIT_VERIFIED_UPDATE_ADAPTER
    delete process.env.COGPIT_VERIFIED_UPDATE_SHIM
    if (verifiedAdapter(settings.transport)) {
      paths.unshift(settings.transport.adapter)
      process.env.COGPIT_VERIFIED_UPDATE_ADAPTER = join(settings.transport.adapter, "codex.cmd")
      process.env.COGPIT_VERIFIED_UPDATE_SHIM = join(settings.bin, "codex.cmd")
    }
    process.env.PATH = [...paths, process.env.PATH].join(";")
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

