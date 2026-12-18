import https from "node:https"
import http from "node:http"
import { randomBytes, randomUUID } from "node:crypto"
import { join } from "node:path"
import { spawn } from "node:child_process"
import { writeFileSync } from "node:fs"
import { setTimeout as wait } from "node:timers/promises"

export function proxyUrl(value) {
  const match = /^([a-z0-9.-]+):(\d{1,5})(?::([^:\s]+):([^\s]+))?$/i.exec(value.trim())
  if (!match || +match[2] < 1 || +match[2] > 65535) throw Error("Укажите адрес и порт прокси. Например, proxy.example.org:8080")
  const [,host,port,user,password] = match
  return "http://" + (user ? encodeURIComponent(user) + ":" + encodeURIComponent(password) + "@" : "") + host + ":" + port
}

export function connection(settings, builtIn) {
  const { mode, proxy, key } = settings
  if (!["default","custom","direct"].includes(mode)) throw Error("Выберите способ подключения.")
  if (typeof key !== "string" || !/^[!-~]{8,512}$/.test(key)) throw Error("Проверьте ключ. В нём не должно быть пробелов и переносов строк.")
  const proxyEnv = mode === "direct" ? {} : { HTTPS_PROXY: proxyUrl(mode === "default" ? builtIn : proxy) }
  return { key, agent: new https.Agent({ proxyEnv, keepAlive: true }) }
}

export function validate({key,agent}) {
  return new Promise((resolve,reject) => {
    const req = https.get("https://api.qcode.cc/openai/v1/models", {
      agent, headers: { Authorization: "Bearer " + key }, signal: AbortSignal.timeout(15000)
    }, res => {
      const code = res.statusCode
      res.resume()
      if (code === 200 && res.headers["content-type"]?.includes("json")) return resolve()
      if (code === 401) return reject(Error("qCode не принял ключ. Проверьте его и попробуйте снова."))
      if (code === 403) return reject(Error("qCode отказал в доступе. Проверьте права ключа или смените подключение."))
      if (code === 429) return reject(Error("Достигнут лимит запросов qCode. Повторите попытку позже."))
      reject(Error("Не удалось проверить ключ. Ответ qCode HTTP " + code + "."))
    })
    req.on("error", err => reject(Error(/407/.test(err.message) ? "Прокси не принял логин или пароль." : "Нет связи с qCode. Проверьте интернет или выберите другое подключение.")))
  })
}

const groups = {
  claude: ["api", "claude-opus-5-5 claude-sonnet-5-5 claude-fable-5-2 claude-sonnet-5 claude-haiku-5-5 claude-opus-5 claude-fable-5-1 claude-sonnet-4-6 claude-fable-5 claude-fable-5-2[1m] claude-opus-4-6 claude-opus-4-7 claude-opus-4-8"],
  codex: ["openai", "gpt-6.3-astra gpt-6.2-sol gpt-6.2-astra gpt-6.1-terra gpt-6.1-sol gpt-6-astra gpt-6-sol gpt-5.6-sol gpt-5.6-terra"],
  gemini: ["gemini", "gemini-4-neon"],
  "openai-compatibility": ["openai/v1", "deepseek-v4-flash deepseek-v4-pro deepseek-v4.1-flash glm-5.3 glm-5.3-flash glm-5.4 kimi-k3.1-pro minimax-m4 qwen3.8-flash qwen4-max step-5"]
}

export const models = Object.values(groups).flatMap(([,list]) => list.split(" "))
const token = () => randomBytes(32).toString("hex")
const listen = server => new Promise((resolve,reject) => {
  server.once("error", reject)
  server.listen(0,"127.0.0.1",() => resolve(server.address().port))
})

// Only the main process holds the upstream key. The protocol adapter gets disposable loopback credentials.
export async function gateway(profile, bin, current, forward = https.request) {
  const access = token(), relay = token()
  const server = http.createServer((req,res) => {
    const auth = ["authorization","x-api-key","x-goog-api-key"].find(name => req.headers[name]?.replace(/^Bearer /i,"") === relay)
    if (!auth || req.method !== "POST" || !/^\/(api|openai|gemini)\//.test(req.url)) {
      res.writeHead(403).end()
      return
    }
    const {agent,key} = current()
    const headers = { [auth]: (auth === "authorization" ? "Bearer " : "") + key }
    for (const name of ["content-type","content-length","accept","anthropic-version","anthropic-beta","user-agent","openai-beta","session_id"]) {
      if (req.headers[name]) headers[name] = req.headers[name]
    }
    const upstream = forward({hostname:"api.qcode.cc",path:req.url,method:"POST",headers,agent}, reply => {
      res.writeHead(reply.statusCode, { "content-type":reply.headers["content-type"] || "application/json" })
      reply.on("error", () => res.destroy())
      reply.pipe(res)
    })
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502)
      res.end(JSON.stringify({error:{message:"Нет связи с qCode. Проверьте подключение."}}))
    })
    res.on("close", () => upstream.destroy())
    req.pipe(upstream)
  })
  const relayPort = await listen(server)
  const reserve = http.createServer()
  const port = await listen(reserve)
  const config = join(profile,"gateway.yaml")
  const providers = Object.fromEntries(Object.entries(groups).map(([name,[base,list]]) => [name,[{
    name:"qcode-"+name, "base-url":"http://127.0.0.1:"+relayPort+"/"+base,
    keys:[{"api-key":relay,...(name==="codex" && {"disable-codex-cloaking":true})}],
    models:list.split(" ").map(model => {
      const route = { name:model, alias:model }
      // CLIProxyAPI 8.1.20 drops effort for unknown models. Codex sends
      // "disabled" plus its own time budget when Persistent is selected.
      if (model === "gpt-6.3-astra") {
        route.thinking = { levels:["disabled","low","medium","high","xhigh","max","ultra","persistent"] }
      }
      return route
    })
  }]]))
  writeFileSync(config,JSON.stringify({"config-version":8,server:{host:"127.0.0.1",port,"server-id":randomUUID()},
    management:{"disable-control-panel":true},access:{"api-keys":[access]},oauth:{"auth-dir":join(profile,"gateway-auth")},"api-keys":providers}))
  reserve.close()
  const child = spawn(join(bin,"cli-proxy-api.exe"),["-config",config],{cwd:profile,windowsHide:true,stdio:"ignore"})
  let failed = false
  child.on("error",()=>{failed=true})
  const stop = () => { child.kill(); server.close(); server.closeAllConnections() }
  const base = "http://127.0.0.1:"+port+"/v1"
  for (let i=0;i<100 && child.exitCode===null && !failed;i++) {
    await wait(100)
    const result = await fetch(base+"/models",{headers:{authorization:"Bearer "+access},signal:AbortSignal.timeout(1200)}).catch(()=>null)
    if (result?.ok && (await result.json()).data?.length) return {base,access,stop,child}
  }
  stop()
  throw Error("Не удалось запустить локальное подключение qCode. Перезапустите приложение.")
}
