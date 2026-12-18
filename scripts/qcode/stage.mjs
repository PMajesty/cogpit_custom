import { createPackage, extractAll } from "@electron/asar"
import { execFileSync } from "node:child_process"
import { cpSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join,resolve } from "node:path"
import { proxyUrl } from "./network.mjs"
import { catalog } from "./profile.mjs"

const local = process.env.LOCALAPPDATA
const proxy = process.env.QCODE_DISTRIBUTION_PROXY
if (!proxy) throw Error("Set QCODE_DISTRIBUTION_PROXY for this build only")
proxyUrl(proxy)
const stage = resolve("artifacts/portable")
const resources = join(stage,"resources")
const tools = join(resources,"tools")
const temp = mkdtempSync(resolve("artifacts/stage-"))
const copy = (src,dst) => cpSync(src,dst,{recursive:true,filter:f=>!(/\.(pdb|log|map|tmp)$/i.test(f))})
try {
  mkdirSync(tools,{recursive:true})
  if (!process.argv.includes("--app-only")) {
    const desktop = join(local,"Programs/Cogpit")
    cpSync(desktop,stage,{recursive:true,filter:f=>!/(?:Uninstall Cogpit\.exe|resources|Cogpit\.exe)$/i.test(f)})
    copyFileSync(join(desktop,"Cogpit.exe"),join(stage,"Cogpit QCode.exe"))
    for (const f of ["bin/cogpit-core.exe","cogpit-gear.ico"]) copy(join(desktop,"resources",f),join(resources,f))
    for (const f of ["LICENSE","NOTICE"]) copy(f,join(stage,f))
    const vendor = join(process.env.APPDATA,"npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc")
    copy(vendor,tools)
    copy(process.execPath,join(tools,"node.exe"))
    const adapter = join(process.env.USERPROFILE,".local/share/cogpit-qcode/v8.1.20")
    for (const f of ["cli-proxy-api.exe","LICENSE"]) copy(join(adapter,f),join(tools,f))
    for (const f of ["server.mjs","broker.mjs","node_modules","native","package.json"]) copy(join(local,"QuietComputer/current",f),join(tools,"quiet",f))
    copy(join(local,"ms-playwright/chromium_headless_shell-1217/chrome-headless-shell-win64"),join(tools,"browser"))
    for (const f of ["dotnet.exe","LICENSE.txt","ThirdPartyNotices.txt","host/fxr/8.0.34","shared/Microsoft.NETCore.App/8.0.34","shared/Microsoft.WindowsDesktop.App/8.0.34"]) {
      copy(join("C:/Program Files/dotnet",f),join(tools,"dotnet",f))
    }
  }
  // cogpit-core imports the x64 VC runtime even when it is absent from System32.
  copyFileSync(join(tools,"codex-resources/voice/bin/vcruntime140.dll"),join(resources,"bin/vcruntime140.dll"))
  copyFileSync("scripts/qcode/approve.mjs",join(tools,"approve.mjs"))
  // Read only the catalog embedded in the exact CLI shipped with this build.
  const catalogHome = join(temp,"catalog-home")
  mkdirSync(catalogHome)
  const native = execFileSync(join(tools,"bin/codex.exe"),["debug","models","--bundled"],{
    cwd:catalogHome, env:{...process.env,CODEX_HOME:catalogHome}, windowsHide:true, maxBuffer:16*1024*1024,
  })
  rmSync(catalogHome,{recursive:true,force:true,maxRetries:3})
  writeFileSync(join(tools,"qcode-models.json"),JSON.stringify({models:catalog(JSON.parse(native).models)}))
  extractAll(resolve("artifacts/custom-build/app-stock-3.8.2.asar"),temp)
  const manifest = JSON.parse(readFileSync(join(temp,"package.json")))
  if (manifest.version!=="3.8.2" || manifest.name!=="cogpit") throw Error("Unexpected desktop version")
  writeFileSync(join(temp,"package.json"),JSON.stringify({...manifest,name:"cogpit-qcode",version:"3.8.2-qcode.1",productName:"Cogpit QCode",main:"qcode/start.mjs"}))
  rmSync(join(temp,"out"),{recursive:true})
  copy("out",join(temp,"out"))
  for (const f of ["start.mjs","network.mjs","profile.mjs","setup.cjs","setup.js","setup.html"]) copy(join("scripts/qcode",f),join(temp,"qcode",f))
  writeFileSync(join(temp,"qcode/default.txt"),proxy)
  await createPackage(temp,join(resources,"app.asar"))
} finally {
  rmSync(temp,{recursive:true,force:true,maxRetries:3})
}
