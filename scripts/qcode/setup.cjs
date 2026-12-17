const {contextBridge,ipcRenderer} = require("electron")
contextBridge.exposeInMainWorld("setup",{
  read:()=>ipcRenderer.invoke("qcode:read"),
  save:input=>ipcRenderer.invoke("qcode:save",input)
})
