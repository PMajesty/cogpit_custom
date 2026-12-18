import { configureDesktopStartup } from "./desktopStartup.ts"
import { app, BrowserWindow, dialog, ipcMain, Menu, shell, utilityProcess } from "electron"
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { initUpdater } from "./updater.ts"
import { appMenuTemplate } from "./appMenu.ts"
import { loadingPageUrl } from "./loadingPage.ts"
import { postToastClick, watchToastClicks } from "./windowsToastRelay.ts"
import { isRevealNotificationMessage } from "../shared/notifications"
import { installNavigationPolicy } from "./navigationPolicy.ts"
import {
  ATTENTION_WINDOW_EVENTS,
  handleWorkerNotification,
  registerWindowsToastClicks,
  revealSession,
  startAttentionReporting,
} from "./notifications.ts"
import { callRendererHook } from "./rendererHooks.ts"
import { startupFailureMessage, waitForServerReady } from "./serverStartup.ts"
import { loginShellPath } from "./shellPath.ts"
import { openStartupLog, recordServerEvent, type StartupLog } from "./startupLog.ts"
import { bundledCoreBinary } from "./bundledCore.ts"
import { trackWindowTopEdge } from "./windowFrame.ts"

import { showFileActions } from "./fileActions.ts"

ipcMain.on("file:show-actions", (event, path: unknown) => {
  const win = mainWindow
  if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) return
  if (!appOrigin || new URL(event.senderFrame.url).origin !== appOrigin) return
  showFileActions(win, path)
})

const portable = !!process.env.COGPIT_QCODE_WORKSPACE
if (!portable) configureDesktopStartup()

// Windows routes toasts through this ID; it must match the electron-builder
// appId or notifications are silently dropped.
if (process.platform === "win32") {
  app.setAppUserModelId(portable ? "com.cogpit.qcode" : "com.cogpit.app")
  // The Start menu shortcut and the COM server must agree across launches.
  app.setToastActivatorCLSID(portable ? "{17C5C6E5-9221-4267-8814-D4338304DA07}" : "{6C4F107A-ADFC-4A03-B55A-F285C6FDFBC5}")
}

/** The production renderer build, served by the local server. */
const STATIC_DIR = join(__dirname, "../renderer")

let notificationSoundEnabled = true
let mainWindow: BrowserWindow | null = null
let serverProcess: Electron.UtilityProcess | null = null
/** Known once the server is listening; until then windows show the loading page. */
let appOrigin: string | null = null
let quitting = false
const SERVER_SERVICE = "Cogpit API server"
const serverEvent = (event: string) => recordServerEvent(() => app.getPath("logs"), event)
app.on("child-process-gone", (_event, details) => {
  if (details.name === SERVER_SERVICE) serverEvent(`process gone reason=${details.reason} code=${details.exitCode} quitting=${quitting}`)
})
/** Aborted on quit so a slow login shell is not left running. */
const shellPathProbe = new AbortController()
/** Set once the worker exists; re-reports desktop presence to it. */
let reportAttention: (() => void) | null = null

function processName(metric: Electron.ProcessMetric): string {
  if (metric.pid === serverProcess?.pid) return "Server"
  if (metric.type === "Browser") return "App"
  if (metric.type === "Tab") return "Renderer"
  if (metric.type === "GPU") return "GPU"
  if (metric.type === "Utility") return metric.serviceName || "Utility"
  return metric.type
}

ipcMain.handle("performance:get-snapshot", () => ({
  capturedAt: Date.now(),
  processes: app.getAppMetrics().map((metric) => ({
    pid: metric.pid,
    name: processName(metric),
    type: metric.type,
    cpuPercent: metric.cpu.percentCPUUsage,
    memoryMb: metric.memory.workingSetSize / 1024,
    ...(typeof metric.cpu.idleWakeupsPerSecond === "number"
      ? { idleWakeupsPerSecond: metric.cpu.idleWakeupsPerSecond }
      : {}),
  })),
}))

/**
 * macOS insets its traffic lights into the hidden title bar; Windows has no
 * equivalent, so the native Window Controls Overlay has to draw the
 * minimize/maximize/close buttons or the window cannot be closed.
 */
function titleBarOptions(): Electron.BrowserWindowConstructorOptions {
  if (process.platform === "win32") {
    return {
      titleBarStyle: "hidden",
      titleBarOverlay: { color: "#00000000", symbolColor: "#888888", height: 40 },
    }
  }
  return { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 14 } }
}

function createWindow(): BrowserWindow {
  const iconPath = process.platform === "win32"
    ? (app.isPackaged ? join(process.resourcesPath, "cogpit-gear.ico") : join(__dirname, "../../build/icon.ico"))
    : undefined
  const icon = iconPath && existsSync(iconPath) ? iconPath : undefined
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 800,
    minHeight: 600,
    title: "Cogpit",
    icon,
    ...titleBarOptions(),
    backgroundColor: "#171717",
    webPreferences: {
      preload: join(__dirname, "../preload/preload.cjs"),
      partition: portable ? "persist:qcode-" + process.env.COGPIT_QCODE_ACCOUNT : undefined,
      additionalArguments: portable ? ["--qcode-workspace=" + process.env.COGPIT_QCODE_WORKSPACE] : [],
      sandbox: true,
      contextIsolation: true,
      // Session I/O lives in the utility process, so hidden windows can safely
      // throttle renderer timers and animation frames to save power.
      backgroundThrottling: true,
    },
  })
  if (icon) win.setAppDetails({ appId: portable ? "com.cogpit.qcode" : "com.cogpit.app", appIconPath: icon })
  mainWindow = win
  if (process.platform === "win32") trackWindowTopEdge(win)

  for (const event of ATTENTION_WINDOW_EVENTS) {
    // Electron declares one overload per event name, so a union needs narrowing.
    win.on(event as "focus", () => reportAttention?.())
  }

  win.on("closed", () => {
    mainWindow = null
    reportAttention?.()
  })

  if (appOrigin) openApp(win, appOrigin)
  else win.loadURL(loadingPageUrl(readAppMark())).catch(() => {})

  // The worker may already be reporting presence; re-report now that there is a window.
  reportAttention?.()
  return win
}

/** Always load from the local server: it serves the built renderer and every API route on one origin. */
function openApp(win: BrowserWindow, origin: string): void {
  installNavigationPolicy(win.webContents, origin, (url) => shell.openExternal(url))
  win.loadURL(origin)
}

function readAppMark(): string | null {
  try {
    return readFileSync(join(STATIC_DIR, "cogpit.svg"), "utf8")
  } catch {
    return null
  }
}

function openKeyboardShortcuts(): void {
  const win = mainWindow ?? createWindow()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  void callRendererHook(win, "__cogpitOpenKeyboardShortcuts").then((handled) => {
    if (!handled) console.error("[main] Keyboard shortcuts could not reach the renderer")
  })
}

/**
 * Fork the API server into a utilityProcess so that heavy work
 * (child processes, PTY I/O, SQLite queries) never blocks the
 * main process event loop or freezes the renderer.
 */
function startServerWorker(userDataDir: string, isDev: boolean, log: StartupLog): Promise<number> {
  // Windows file dialogs need the real user profile. Only the server and its tools use the isolated home.
  const home = portable && process.env.COGPIT_QCODE_HOME
  const env = home ? { ...process.env, HOME: home, USERPROFILE: home } : undefined
  const worker = utilityProcess.fork(join(__dirname, "server-worker.js"), [], { stdio: "pipe", serviceName: SERVER_SERVICE, ...(env && { env }) })
  serverProcess = worker

  // Piped rather than inherited so startup output also reaches the log a
  // failed launch points at.
  worker.stdout?.on("data", (chunk: Buffer) => {
    process.stdout.write(chunk)
    log.write(chunk)
  })
  worker.stderr?.on("data", (chunk: Buffer) => {
    if (/FATAL ERROR:[^\r\n]*heap out of memory/i.test(chunk.toString("utf8"))) serverEvent("worker fatal error: JavaScript heap exhausted")
    process.stderr.write(chunk)
    log.write(chunk)
  })

  // The worker cannot construct Notifications itself; it asks us to. Clicks
  // are reported back so notification history reflects them.
  worker.on("message", (msg: unknown) => {
    if (isRevealNotificationMessage(msg)) {
      void revealSession(msg.nav, mainWindow)
    } else {
      handleWorkerNotification(msg, mainWindow, (reply) => serverProcess?.postMessage(reply), notificationSoundEnabled)
    }
  })

  // ...and it cannot see window focus, so we tell it when to use the phone.
  reportAttention = startAttentionReporting(
    () => mainWindow,
    (message) => serverProcess?.postMessage(message),
  )

  worker.on("exit", (code) => {
    serverEvent(`exit code=${code} ready=${appOrigin !== null} quitting=${quitting}`)
    if (code !== 0 && code !== null) {
      console.error(`[main] Server worker exited with code ${code}`)
    }
    if (serverProcess === worker) serverProcess = null
    if (quitting || !appOrigin) return
    appOrigin = null
    const options: Electron.MessageBoxOptions = {
      type: "error", title: "Cogpit server disconnected", message: "The local chat server stopped.",
      detail: "Chat activity is unavailable. A running turn may have been interrupted. Restart Cogpit to reconnect.",
      buttons: ["Restart Cogpit", "Dismiss"], defaultId: 0, cancelId: 1,
    }
    const prompt = mainWindow && !mainWindow.isDestroyed()
      ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options)
    void prompt.then(({ response }) => {
      if (response === 0 && !quitting) { app.relaunch(); app.quit() }
    }).catch(() => serverEvent("recovery dialog unavailable"))
  })

  const ready = waitForServerReady(worker)
  // An unpackaged run (electron:dev, electron:preview) uses the checkout's own core build.
  const coreBin = app.isPackaged ? bundledCoreBinary(process.resourcesPath) : undefined
  worker.postMessage({ staticDir: STATIC_DIR, userDataDir, isDev, coreBin })
  return ready
}

function failStartup(err: unknown, logPath: string | null): void {
  console.error("[main] Cogpit could not start:", err)
  // Quitting mid-start kills the worker, which is not a failure to report.
  if (!quitting) dialog.showErrorBox("Cogpit could not start", startupFailureMessage(err, logPath))
  app.quit()
}

async function startApp(): Promise<void> {
  const profile = app.getPath("userData")
  if (process.platform === "win32" && !portable && !app.requestSingleInstanceLock()) {
    if (process.argv.some(arg => /^[-/]Embedding$/i.test(arg))) {
      // Windows can launch a separate COM host when the UI is elevated.
      registerWindowsToastClicks((_nav, id) => {
        postToastClick(profile, id)
        app.quit()
      })()
    } else {
      postToastClick(profile, null)
      app.quit()
    }
    return
  }
  const muteFile = join(profile, "agent-notifications-muted")
  notificationSoundEnabled = !existsSync(muteFile)
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(process.platform, {
    notificationSound: {
      enabled: notificationSoundEnabled,
      setEnabled(enabled) {
        notificationSoundEnabled = enabled
        try {
          if (enabled) rmSync(muteFile, { force: true })
          else writeFileSync(muteFile, "")
        } catch (err) { console.error("[main] Could not save notification sound preference:", err) }
      },
    },
    openExternal: (url) => void shell.openExternal(url),
    openKeyboardShortcuts,
  })))

  // Show the window straight away; the server can take seconds to start.
  createWindow()
  const readyForToastClicks = registerWindowsToastClicks((nav, historyId) => {
    void revealSession(nav, mainWindow ?? createWindow())
    if (historyId) serverProcess?.postMessage({ type: "notification-clicked", historyId })
  })
  // macOS: re-create window when dock icon clicked
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  // GUI apps don't inherit the user's shell PATH, and the server worker needs
  // it to find the agent CLIs.
  const shellPath = await loginShellPath(process.env.SHELL || "/bin/zsh", { signal: shellPathProbe.signal })
  if (shellPath) process.env.PATH = shellPath
  if (quitting) return

  const startupLog = openStartupLog(() => app.getPath("logs"))
  let port: number
  try {
    port = await startServerWorker(app.getPath("userData"), !!process.env.ELECTRON_RENDERER_URL, startupLog)
  } catch (err) {
    failStartup(err, startupLog.path)
    return
  } finally {
    startupLog.close()
  }

  console.log(`Cogpit server ready on port ${port} (utility process)`)
  appOrigin = `http://127.0.0.1:${port}`
  serverEvent(`ready pid=${serverProcess?.pid} port=${port}`)
  if (!portable) initUpdater()
  if (mainWindow) openApp(mainWindow, appOrigin)
  readyForToastClicks()
  if (process.platform === "win32") {
    const stop = watchToastClicks(profile, historyId => {
      if (historyId) serverProcess?.postMessage({ type: "open-notification", historyId })
      else void revealSession({ dirName: null, sessionId: null }, mainWindow)
    })
    app.once("before-quit", stop)
  }
}

// Anything else that throws during startup would otherwise leave the app
// running with no server and nothing on screen to say so.
app.whenReady().then(startApp).catch((err: unknown) => failStartup(err, null))

// Quit when all windows are closed (except on macOS)
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit()
  }
})

// Clean up the server worker when the app quits
app.on("before-quit", () => {
  quitting = true
  shellPathProbe.abort()
  if (!serverProcess) return
  const pid = serverProcess.pid
  // Windows has no process groups, so killing the worker alone orphans every
  // claude/codex/git/PTY process it spawned.
  if (process.platform === "win32" && pid) {
    try {
      execFileSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" })
    } catch {
      serverProcess.kill()
    }
  } else {
    serverProcess.kill()
  }
  serverProcess = null
})
