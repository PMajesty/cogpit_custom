import { app, BrowserWindow, Notification, powerMonitor } from "electron"
import {
  computeDesktopAttention,
  isNotifyMessage,
  isViewingSession,
  sessionPath,
  type DesktopAttentionMessage,
  type NotificationClickedMessage,
  type NotificationNav,
  type NotifyMessage,
} from "../shared/notifications"
import { callRendererHook } from "./rendererHooks"

/** Idle time changes without emitting events, so it has to be sampled. */
const IDLE_POLL_MS = 30_000

/**
 * Tell the server whether the user is at the desktop, so it can route to the
 * phone when they are not.
 *
 * Reported on lock/suspend events and re-sampled on a slow timer, because
 * "walked away" produces no event at all — it is simply the absence of input.
 */
export function startAttentionReporting(
  getWindow: () => BrowserWindow | null,
  post: (message: DesktopAttentionMessage) => void,
): () => void {
  let locked = false
  let lastPosted: boolean | null = null

  function report(): void {
    const win = getWindow()
    const attended = computeDesktopAttention({
      hasWindow: !!win && !win.isDestroyed(),
      locked,
      idleSeconds: powerMonitor.getSystemIdleTime(),
    })
    // The poll would otherwise repost the same value every 30s.
    if (attended === lastPosted) return
    lastPosted = attended
    post({ type: "desktop-attention", attended })
  }

  function setLocked(value: boolean): void {
    locked = value
    report()
  }

  powerMonitor.on("lock-screen", () => setLocked(true))
  powerMonitor.on("unlock-screen", () => setLocked(false))
  powerMonitor.on("suspend", () => setLocked(true))
  powerMonitor.on("resume", () => setLocked(false))

  setInterval(report, IDLE_POLL_MS).unref()
  report()

  return report
}

/**
 * Window events after which presence may have changed. Attached by the caller,
 * which owns the window lifecycle.
 */
export const ATTENTION_WINDOW_EVENTS = [
  "focus",
  "blur",
  "show",
  "hide",
  "minimize",
  "restore",
] as const

/**
 * Present a notification requested by the server utilityProcess.
 *
 * Suppressed only when the window is focused *and* already showing that
 * session — a backgrounded, minimized, or differently-scrolled window is worth
 * interrupting for.
 */
export function handleWorkerNotification(
  message: unknown,
  win: BrowserWindow | null,
  postToWorker?: (message: NotificationClickedMessage) => void,
): void {
  if (!isNotifyMessage(message)) return

  // Runs at the top of a main-process event handler, where a throw would be an
  // uncaught exception that takes the app down.
  try {
    const live = win && !win.isDestroyed() ? win : null
    if (live && isWindowActive(live) && isViewingSession(live.webContents.getURL(), message.nav)) {
      if (message.foregroundToast) void callRendererHook(live, "__cogpitStatusToast", JSON.stringify({ title: message.title, body: message.body, id: message.historyId }))
      return
    }
    if (!Notification.isSupported()) return

    const windows = process.platform === "win32" && typeof Notification.handleActivation === "function"
    const notification = new Notification(windows
      ? { toastXml: windowsToastXml(message) }
      : { title: message.title, body: message.body })
    if (!windows) notification.on("click", () => {
      void revealSession(message.nav, live)
      if (message.historyId) postToWorker?.({ type: "notification-clicked", historyId: message.historyId })
    })
    notification.show()
    app.dock?.bounce("informational")
  } catch (err) {
    console.error("[main] Failed to present notification:", err)
  }
}

function escapeXml(text: string): string {
  return text.replace(/[^\t\n\r\u{20}-\u{d7ff}\u{e000}-\u{fffd}\u{10000}-\u{10ffff}]/gu, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")
}

export function windowsToastXml(message: NotifyMessage): string {
  const args = new URLSearchParams({ type: "click" })
  if (message.nav.dirName && message.nav.sessionId) {
    args.set("dir", message.nav.dirName)
    args.set("session", message.nav.sessionId)
  }
  if (message.historyId) args.set("history", message.historyId)
  return `<toast launch="${escapeXml(args.toString())}"><visual><binding template="ToastGeneric"><text>${escapeXml(message.title)}</text><text>${escapeXml(message.body)}</text></binding></visual></toast>`
}

/** Windows delivers clicks through COM, including after the original toast or process is gone. */
export function registerWindowsToastClicks(getWindow: () => BrowserWindow, post: (reply: NotificationClickedMessage) => void): () => void {
  if (process.platform !== "win32" || !Notification.isSupported()) return () => {}
  return () => Notification.handleActivation(details => {
    if (details.type !== "click") return
    const args = new URLSearchParams(details.arguments)
    void revealSession({ dirName: args.get("dir"), sessionId: args.get("session") }, getWindow())
    const historyId = args.get("history")
    if (historyId) post({ type: "notification-clicked", historyId })
  })
}

function isWindowActive(win: BrowserWindow): boolean {
  return win.isFocused() && win.isVisible() && !win.isMinimized()
}

/** Bring Cogpit forward and route the SPA to the session that notified. */
async function revealSession(nav: NotificationNav, target: BrowserWindow | null): Promise<void> {
  const win = target && !target.isDestroyed() ? target : BrowserWindow.getAllWindows()[0]
  if (!win || win.isDestroyed()) return

  if (win.isMinimized()) win.restore()
  if (process.platform === "win32" || !win.isVisible()) win.show()
  if (process.platform === "win32") win.moveTop()
  win.focus()
  if (process.platform !== "win32") {
    app.focus({ steal: true })
  } else if (!win.isFocused()) {
    // Windows can deny a foreground steal; flashing the taskbar button is the
    // sanctioned way to ask for attention instead.
    win.flashFrame(true)
    win.once("focus", () => win.flashFrame(false))
  }

  const path = sessionPath(nav)
  if (!path) return

  if (!(await callRendererHook(win, "__cogpitRevealSession", path))) {
    console.error("[main] Notification click could not reach the renderer:", path)
  }
}
