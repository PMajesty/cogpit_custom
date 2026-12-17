import { pathToFileURL } from "node:url"
import { resolve,join } from "node:path"
import { mkdtempSync,rmSync } from "node:fs"
import { setTimeout as wait } from "node:timers/promises"
import { tmpdir } from "node:os"
import assert from "node:assert/strict"
import { prepare } from "./profile.mjs"
import { parse } from "smol-toml"

const bin=resolve(process.argv[2] || "artifacts/portable/resources/tools")
const sdk=join(bin,"quiet/node_modules/@modelcontextprotocol/sdk/dist/esm/client")
const {Client}=await import(pathToFileURL(join(sdk,"index.js")))
const {StdioClientTransport}=await import(pathToFileURL(join(sdk,"stdio.js")))
const temp=mkdtempSync(join(tmpdir(),"quiet-test-"))
try {
  const {cli}=prepare(temp,bin,{base:"http://127.0.0.1:1/v1",access:"fixture"})
  const {readFileSync}=await import("node:fs")
  const config=parse(readFileSync(join(cli,"config.toml"),"utf8"))
  for (const [name,server] of Object.entries(config.mcp_servers)) {
    const client=new Client({name:"packaging",version:"1"})
    try {
      await client.connect(new StdioClientTransport({...server,env:{...server.env,PATH:"C:\\Windows\\System32",LOCALAPPDATA:temp,APPDATA:temp,USERPROFILE:temp,TEMP:temp,TMP:temp}}))
      const names=(await client.listTools()).tools.map(t=>t.name)
      console.log(name,names.length)
      if(name==="quiet_computer") {
        assert(names.includes("desktop_inspect"))
        const answer=await client.callTool({name:"desktop_windows",arguments:{}})
        assert(!answer.isError,"Native Windows helper failed")
      } else {
        assert(names.includes("browser_navigate"))
        if(name==="quiet_web") {
          const answer=await client.callTool({name:"browser_navigate",arguments:{url:"about:blank"}})
          assert(!answer.isError,answer.content[0].text.slice(0,320))
          await client.callTool({name:"browser_close",arguments:{}})
        }
      }
    } finally {await client.close()}
  }
} finally {await wait(1000);rmSync(temp,{recursive:true,force:true,maxRetries:4})}
