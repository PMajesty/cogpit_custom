import { once } from "node:events"
import { test } from "node:test"
import assert from "node:assert/strict"
import { connection, gateway, models, proxyUrl } from "./network.mjs"
import { catalog, prepare, extensionChannel } from "./profile.mjs"
import { parse } from "smol-toml"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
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
    const bin=join(temp,"embedded tools")
    mkdirSync(bin)
    const native=models.filter(slug=>slug.startsWith("gpt-")).map(slug=>({
      slug, model_messages:{instructions_template:"Instructions for "+slug},
      default_reasoning_level:"low", supported_reasoning_levels:[{effort:"low"}],
    }))
    assert.throws(()=>catalog(native),/must support Persistent/)
    const astra=native.find(model=>model.slug==="gpt-6.3-astra")
    astra.supported_reasoning_levels.push({effort:"medium"},{effort:"persistent"})
    astra.model_messages.persistent_instructions="Continue"
    astra.model_messages.persistent_turn_budget={budget_seconds:86400}
    const entries=catalog(native)
    writeFileSync(join(bin,"qcode-models.json"),JSON.stringify({models:entries}))
    const {cli}=prepare(temp,bin,{access:"test-local-only",base:"http://127.0.0.1:1234/v1"})
    const source=readFileSync(join(cli,"config.toml"),"utf8")
    const config=parse(source)
    assert.equal(config.sandbox_mode,"workspace-write")
    assert.equal(config.approval_policy,"on-request")
    assert(!source.includes("test-local-only"))
    assert.deepEqual(Object.keys(config.mcp_servers),["quiet_computer","quiet_web","quiet_browser"])
    for(const entry of Object.values(config.mcp_servers))assert.equal(entry.default_tools_approval_mode,"prompt")
    assert.equal(entries.length,new Set(models).size)
    const saved=JSON.parse(readFileSync(config.model_catalog_json,"utf8")).models
    assert.equal(saved.find(m=>m.slug==="gpt-6.3-astra" && m.visibility==="list")?.display_name,"GPT-6.3 Astra")
    assert(saved.some(m=>m.slug==="gpt-6.2-astra"))
    assert(entries.find(item=>item.slug===config.model))
    assert.equal(config.model_reasoning_effort,undefined)
    assert(entries.every(item=>item.supported_reasoning_levels.some(o=>o.effort===item.default_reasoning_level)))
    assert.deepEqual(saved.filter(m=>m.supported_reasoning_levels.some(e=>e.effort==="persistent")).map(m=>m.slug),[astra.slug])
    assert.deepEqual(saved.find(m=>m.slug===astra.slug).model_messages,astra.model_messages)
    assert.equal(saved.find(m=>m.slug==="gemini-4-neon").default_reasoning_level,"high")
    assert.match(saved.find(m=>m.slug==="claude-opus-5-5").base_instructions,/You are Claude/)
  } finally {rmSync(temp,{recursive:true,force:true})}
})

test("All adapter protocols reach the fixed host, without persisting the remote key", {skip:process.platform!=="win32"},async()=>{
  const temp=mkdtempSync(join(tmpdir(),"qcode-gateway-"))
  const key="unused-fixture-secret"
  const requests=[]
  const mock=createServer(async(req,res)=>{
    let body=""
    for await (const chunk of req) body+=chunk
    requests.push(JSON.parse(body))
    res.writeHead(400).end('{"error":{"message":"fixture"}}')
  })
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
    for (const effort of ["high","max","disabled"]) {
      const body=JSON.stringify({input:"fixture",model:"gpt-6.3-astra",reasoning:{effort},stream:true})
      await fetch(adapter.base+"/responses",{headers,method:"POST",body})
      assert.equal(requests.at(-1).reasoning?.effort,effort)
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
