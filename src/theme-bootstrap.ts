import { applyTheme } from "./lib/themes"
import { shownDeviceTheme } from "./lib/deviceThemes"
import { getActiveDeviceId } from "./lib/device"
import { requestPublicHello } from "./lib/publicHello"
import { isSharedPath } from "./lib/sharePath"

applyTheme(shownDeviceTheme(getActiveDeviceId()))

if (!isSharedPath(location.pathname)) {
  window.__cogpitPublicHello = requestPublicHello().catch(() => null)
}

if (navigator.userAgent.includes("Electron")) {
  document.documentElement.classList.add("electron")
  if (navigator.userAgent.includes("Windows")) document.documentElement.classList.add("electron-win")
}
