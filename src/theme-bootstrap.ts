import { applyTheme } from "./lib/themes"
import { shownDeviceTheme } from "./lib/deviceThemes"
import { getActiveDeviceId } from "./lib/device"
import { requestPublicHello } from "./lib/publicHello"
import { isSharedPath } from "./lib/sharePath"

applyTheme(shownDeviceTheme(getActiveDeviceId()))

if (!isSharedPath(location.pathname)) {
  window.__cogpitPublicHello = requestPublicHello().catch(() => null)
  // The host's first frame uses these faces for labels and counters.
  void document.fonts?.load('14px "Geist Variable"', "Cogpit").catch(() => {})
  void document.fonts?.load('14px "Geist Mono Variable"', "0").catch(() => {})
}

if (navigator.userAgent.includes("Electron")) {
  document.documentElement.classList.add("electron")
  if (navigator.userAgent.includes("Windows")) document.documentElement.classList.add("electron-win")
}
