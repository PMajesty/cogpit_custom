import { createHash, randomUUID } from "node:crypto"
import { app, BrowserWindow, dialog, ipcMain, safeStorage } from "electron"
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { connection, gateway, validate } from "./network.mjs"
import { prepare } from "./profile.mjs"

const root = join(process.env.APPDATA || app.getPath("appData"),"Cogpit QCode")
mkdirSync(root,{recursive:true})
app.setPath("userData",root)
app.setName("Cogpit QCode")
app.commandLine.appendSwitch("lang","ru")
const bin = join(process.resourcesPath,"tools")
const file = join(root,"connection.bin")
const builtIn = readFileSync(join(import.meta.dirname,"default.txt"),"utf8").trim()
let settings, live, panel, adapter
const mainWindow = () => BrowserWindow.getAllWindows().find(w=>w!==panel)
function showSettings() {
  if (panel) return panel.focus()
  const parent = mainWindow()
  panel = new BrowserWindow({
    parent,modal:!!parent,width:720,height:680,minWidth:490,minHeight:540,
    title:"Подключение qCode",autoHideMenuBar:true,backgroundColor:"#141619",
    webPreferences:{preload:join(import.meta.dirname,"setup.cjs"),contextIsolation:true,sandbox:true}
  })
  panel.setMenu(null)
  panel.webContents.setWindowOpenHandler(()=>({action:"deny"}))
  panel.webContents.on("will-navigate",e=>e.preventDefault())
  panel.on("closed",()=>{panel=null; if (!adapter) app.quit()})
  void panel.loadFile(join(import.meta.dirname,"setup.html"))
}
function fromPanel(event) {
  return panel && event.sender===panel.webContents && event.senderFrame===panel.webContents.mainFrame
}
ipcMain.handle("qcode:read",e=>fromPanel(e) && ({
  saved:!!settings,mode:settings?.mode || "default",hasProxy:!!settings?.proxy,
  unreadable:!settings && existsSync(file)
}))
ipcMain.handle("qcode:save",async(e,input)=>{
  if (!fromPanel(e)) return
  const next = {key:input.key.trim() || settings?.key,mode:input.mode,proxy:input.proxy.trim() || settings?.proxy || ""}
  let candidate
  try {
    candidate = connection(next,builtIn)
    await validate(candidate)
  } catch (error) {
    candidate?.agent.destroy()
    return error.message
  }
  if (!fromPanel(e)) return
  const switchKey = settings && settings.key !== next.key
  if (switchKey && dialog.showMessageBoxSync(panel,{
    type:"question",buttons:["Отмена","Сменить ключ"],cancelId:0,defaultId:0,
    message:"Открыть отдельную историю для нового ключа?",
    detail:"Cogpit перезапустится. Текущие задачи остановятся. Чтобы вернуться к этим чатам, снова введите прежний ключ."
  }) !== 1) {
    candidate.agent.destroy()
    return "Ключ остался прежним."
  }
  try {
    if (!safeStorage.isEncryptionAvailable()) throw Error()
    writeFileSync(file+".tmp",safeStorage.encryptString(JSON.stringify(next)))
    renameSync(file+".tmp",file)
  } catch {
    candidate.agent.destroy()
    return "Windows не удалось сохранить ключ. Проверьте права на папку профиля."
  }
  if (switchKey) {
    app.relaunch()
    app.quit()
    return
  }
  live = candidate
  settings = next
  if (adapter) panel.close()
  else await launch().catch(fatal)
})
function fatal(error) {
  console.error(error.message)
  dialog.showErrorBox("Не удалось запустить Cogpit","Проверьте доступ к папке приложения и перезапустите Cogpit.\n"+error.message)
  app.quit()
}

async function launch() {
  const account = createHash("sha256").update(settings.key).digest("hex").slice(0,24)
  const profile = join(root,"profiles",account)
  mkdirSync(profile,{recursive:true})
  app.setPath("userData",profile)
  adapter = await gateway(profile,bin,()=>live)
  app.once("before-quit",()=>adapter.stop())
  const {home,workspace,cli} = prepare(profile,bin,adapter)
  for (const key of Object.keys(process.env)) {
    if (/^(COGPIT_|CODEX_|OPENAI_|ANTHROPIC_|CLAUDE_|QCODE_|ELECTRON_RENDERER_URL|PLAYWRIGHT_MCP_EXTENSION_TOKEN)/i.test(key)) delete process.env[key]
  }
  Object.assign(process.env,{COGPIT_QCODE_HOME:home,CODEX_HOME:cli,COGPIT_QCODE_WORKSPACE:workspace,COGPIT_QCODE_ACCOUNT:account,
    COGPIT_QCODE_TOOLS:bin,COGPIT_QCODE_GRANTS:"\\\\.\\pipe\\CogpitQCode-" + randomUUID() + "-",
    PATH:[bin,join(bin,"bin"),join(bin,"codex-path"),process.env.PATH].join(";")})
  process.chdir(workspace)
  function fromChat(event) {
    const win=mainWindow()
    return win && event.sender===win.webContents && event.senderFrame===win.webContents.mainFrame && /^http:\/\/127\.0\.0\.1:\d+\//.test(event.senderFrame.url)
  }
  ipcMain.on("qcode:settings",event=>{if(fromChat(event)) showSettings()})
  ipcMain.handle("qcode:check",async event=>{
    if (!fromChat(event)) return
    try { await validate(live); return "" }
    catch (error) { return error.message }
  })
  await import("../out/main/main.js")
  if (panel && !mainWindow()) await new Promise(resolve=>app.once("browser-window-created",resolve))
  panel?.close()
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on("second-instance",()=>{const win=panel || mainWindow();win?.restore();win?.focus()})
  app.whenReady().then(async()=>{
    try {
      const saved = JSON.parse(safeStorage.decryptString(readFileSync(file)))
      live = connection(saved,builtIn)
      settings = saved
    } catch { return showSettings() }
    await launch()
  }).catch(fatal)
}
