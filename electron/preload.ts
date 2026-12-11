/// <reference lib="dom" />
import { contextBridge, ipcRenderer } from "electron"

ipcRenderer.on("window:top-edge", (_event, visible: boolean) => {
  document.documentElement?.toggleAttribute("data-window-top-edge", visible)
})

contextBridge.exposeInMainWorld("electronUpdater", {
  getState: () => ipcRenderer.invoke("update:get-state"),
  onState: (cb: (state: unknown) => void) => {
    const listener = (_event: unknown, state: unknown) => cb(state)
    ipcRenderer.on("update:state", listener)
    return () => { ipcRenderer.removeListener("update:state", listener) }
  },
  install: () => ipcRenderer.invoke("update:install"),
})

contextBridge.exposeInMainWorld("electronPerformance", {
  getSnapshot: () => ipcRenderer.invoke("performance:get-snapshot"),
})

contextBridge.exposeInMainWorld("cogpitFiles", {
  showActions: (path: string) => ipcRenderer.send("file:show-actions", path),
})
