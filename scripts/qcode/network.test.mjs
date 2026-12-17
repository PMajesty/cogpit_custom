import { once } from "node:events"
import { test } from "node:test"
import assert from "node:assert/strict"
import { connection, gateway, models, proxyUrl } from "./network.mjs"
import { catalog, prepare, extensionChannel } from "./profile.mjs"
import { parse } from "smol-toml"
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { request, createServer } from "node:http"

test("Only a valid connection is accepted. Direct mode ignores proxies.",()=>{
  assert.equal(proxyUrl("host:1234"),"http://host:1234")
  assert.equal(proxyUrl("host:8080:u:p@ss:word"),"http://u:p%40ss%3Aword@host:8080")
  for(const s of ["bad","host:0","host:80000","user@evil:80","host:80::x","http://host:80","host:80:u:\na"]) assert.throws(()=>proxyUrl(s))
  assert.throws(()=>connection({key:"abcdefgh\nabc",mode:"direct"}))
  assert.throws(()=>connection({key:"abcdefgh",mode:"invalid"}))
  connection({key:"abcdefgh",mode:"direct",proxy:"invalid"},"invalid").agent.destroy()
})

test("Only a profile with the extension selects Edge, with Chrome first when both are available",()=>{
  const temp=mkdtempSync(join(tmpdir(),"qcode-browser-"))
  try {
    assert.equal(extensionChannel(temp),"chrome")
    const ext="Extensions/mmlmfjhmonkocbjadbfplnigmagldckm"
    mkdirSync(join(temp,"Microsoft/Edge/User Data/Profile 2",ext),{recursive:true})
    assert.equal(extensionChannel(temp),"msedge")
    mkdirSync(join(temp,"Google/Chrome/User Data/Default",ext),{recursive:true})
    assert.equal(extensionChannel(temp),"chrome")
  } finally {rmSync(temp,{recursive:true,force:true})}
})

test("Catalog and permissions match the shipped tools",()=>{
  const temp=mkdtempSync(join(tmpdir(),"qcode-profile-"))
  try {
    const {cli}=prepare(temp,join(temp,"embedded tools"),{access:"test-local-only",base:"http://127.0.0.1:1234/v1"})
    const source=readFileSync(join(cli,"config.toml"),"utf8")
    const config=parse(source)
    assert.equal(config.sandbox_mode,"workspace-write")
    assert.equal(config.approval_policy,"on-request")
    assert(!source.includes("test-local-only"))
    assert.deepEqual(Object.keys(config.mcp_servers),["quiet_computer","quiet_web","quiet_browser"])
    for(const entry of Object.values(config.mcp_servers))assert.equal(entry.default_tools_approval_mode,"prompt")
    const entries=catalog()
    assert.equal(entries.length,new Set(models).size)
    const saved=JSON.parse(readFileSync(config.model_catalog_json,"utf8")).models
    assert.equal(saved.find(m=>m.slug==="gpt-6.3-astra" && m.visibility==="list")?.display_name,"GPT-6.3 Astra")
    assert(saved.some(m=>m.slug==="gpt-6.2-astra"))
    assert(entries.find(item=>item.slug===config.model))
    assert(entries.every(item=>item.supported_reasoning_levels.some(o=>o.effort===config.model_reasoning_effort)))
  } finally {rmSync(temp,{recursive:true,force:true})}
})

test("All adapter protocols reach the fixed host, without persisting the remote key", {skip:process.platform!=="win32"},async()=>{
  const temp=mkdtempSync(join(tmpdir(),"qcode-gateway-"))
  const key="unused-fixture-secret"
  const mock=createServer((req,res)=>{req.resume();res.writeHead(400);res.end('{"error":{"message":"fixture"}}')})
  await new Promise(resolve=>mock.listen(0,"127.0.0.1",resolve))
  const seen=[]
  const adapter=await gateway(temp,join(process.cwd(),"artifacts/portable/resources/tools"),()=>({key}),(options,cb)=>{
    seen.push(options)
    return request({...options,hostname:"127.0.0.1",port:mock.address().port},cb)
  })
  try {
    assert(!readFileSync(join(temp,"gateway.yaml"),"utf8").includes(key))
    const headers={authorization:"Bearer "+adapter.access,"content-type":"application/json"}
    const list=await (await fetch(adapter.base+"/models",{headers})).json()
    assert.deepEqual(new Set(list.data.map(m=>m.id)),new Set(models))
    for (const model of ["claude-opus-5-5","gpt-6.3-astra","gpt-6.2-sol","gemini-4-neon","deepseek-v4-flash"]) {
      const before=seen.length
      await fetch(adapter.base+"/responses",{headers,method:"POST",body:JSON.stringify({input:"fixture",model,stream:true})})
      assert(seen.length>before,model)
    }
    for (const options of seen) {
      assert.equal(options.hostname,"api.qcode.cc")
      assert(Object.values(options.headers).some(value=>[key,"Bearer "+key].includes(value)))
    }
  } finally {
    mock.close()
    const closed=once(adapter.child,"close")
    adapter.stop()
    await closed
    rmSync(temp,{recursive:true,force:true,maxRetries:3})
  }
})
