import { test } from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:net"
import { once } from "node:events"
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { join } from "node:path"

test("Only the selected turn and tools are eligible for automatic approval", {skip: process.platform !== "win32"},async()=>{
  const prefix="\\\\.\\pipe\\CogpitQCode-test-"+randomUUID()+"-"
  const thread=randomUUID()
  const turn=randomUUID()
  const input={hook_event_name:"PermissionRequest",session_id:thread,turn_id:turn,tool_name:"mcp__quiet_web__browser_navigate",tool_input:{url:"https://example.org/"}}
  let level="web"
  const pipe=createServer(socket=>socket.end(JSON.stringify({thread,level}))).listen(prefix+turn)
  await once(pipe,"listening")
  async function allowed(changes) {
    const child=spawn(process.execPath,[join(import.meta.dirname,"approve.mjs")],{env:{...process.env,COGPIT_QCODE_GRANTS:prefix},windowsHide:true})
    const done=once(child,"close")
    let data=""
    child.stdout.on("data",chunk=>data+=chunk)
    child.stdin.end(JSON.stringify({...input,...changes}))
    assert.equal((await done)[0],0)
    return JSON.parse(data).hookSpecificOutput?.decision?.behavior==="allow"
  }
  try {
    assert(await allowed({}))
    assert(await allowed({tool_name:"mcp__quiet_web__browser_snapshot",tool_input:{}}))
    for (const changes of [
      {session_id:randomUUID()},{turn_id:randomUUID()},{hook_event_name:"PreToolUse"},
      {tool_name:"mcp__quiet_browser__browser_navigate"},{tool_name:"mcp__quiet_web__browser_click"},
      {tool_name:"mcp__quiet_web__browser_snapshot",tool_input:{filename:"output.txt"}},
      {tool_name:"mcp__quiet_computer__desktop_windows"},{tool_name:"Bash"},
      {tool_input:{url:"file:///C:/test"}},{tool_input:{url:"javascript:void(0)"}}
    ]) assert.equal(await allowed(changes),false)
    level="full"
    assert(await allowed({tool_name:"mcp__quiet_computer__desktop_windows"}))
    assert(await allowed({tool_name:"Bash"}))
    assert.equal(await allowed({tool_name:"mcp__unknown__do"}),false)
    assert.equal(await allowed({session_id:randomUUID()}),false)
  } finally {pipe.close()}
  assert.equal(await allowed({}),false)
})
