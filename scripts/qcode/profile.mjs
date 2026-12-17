import { mkdirSync, existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { models } from "./network.mjs"

const reasoning = { low:"Быстрый ответ", medium:"Баланс скорости и глубины", high:"Для сложных задач", xhigh:"Подробный анализ", max:"Максимальная глубина", ultra:"Максимальная глубина с делегированием" }
export function catalog() {
  return models.map((slug,priority) => {
    const claude = slug.startsWith("claude")
    const gpt = slug.startsWith("gpt")
    const context = claude ? (/4-6|4-7/.test(slug) ? 200000 : 1000000) : gpt ? 500000 : 272000
    return {
      slug, display_name:slug, description:slug, priority, visibility:"list", supported_in_api:true,
      context_window:context,max_context_window:context,auto_compact_token_limit:Math.min(240000,context*0.8),
      default_reasoning_level:"medium", default_reasoning_summary:"none", shell_type:"shell_command",
      supported_reasoning_levels:Object.entries(reasoning).slice(0,gpt ? 6 : claude ? 5 : slug.startsWith("gemini") ? 4 : 3).map(([effort,description])=>({effort,description})),
      base_instructions:"You are a helpful assistant working in Cogpit on Windows. Respond in Russian by default unless the user prefers another language. Use the available tools when needed. Ask before irreversible changes, sending messages, sharing data or physical desktop input. Never request credentials in chat. Use quiet_web for isolated web browsing and quiet_computer for local applications. Report tool failures honestly.",
      supports_reasoning_summaries:gpt, support_verbosity:false, supports_parallel_tool_calls:true,
      truncation_policy:{mode:"tokens",limit:10000}, input_modalities:claude || gpt || slug.startsWith("gemini") ? ["text","image"] : ["text"],
      experimental_supported_tools:[],prefer_websockets:false,tool_mode:"direct",supports_search_tool:false
    }
  })
}

export function prepare(profile,bin,{base,access}) {
  const home = join(profile,"runtime")
  const workspace = join(profile,"Чаты")
  const cli = join(home,".codex")
  for (const dir of [cli,workspace,join(home,".claude")]) mkdirSync(dir,{recursive:true})
  const config = join(profile,"config.local.json")
  if (!existsSync(config)) writeFileSync(config,JSON.stringify({claudeDir:join(home,".claude"),defaultAgent:"codex",networkAccess:false,telemetry:false}))
  const json = JSON.stringify
  const modelFile = join(cli,"models.json")
  writeFileSync(modelFile,json({models:catalog()}))
  writeFileSync(join(cli,"auth.json"),json({OPENAI_API_KEY:access}))
  const node = join(bin,"node.exe")
  const quiet = join(bin,"quiet")
  const web = [join(quiet,"node_modules/@playwright/mcp/cli.js"),"--ignore-roots","--no-webmcp","--caps","vision,pdf,devtools","--output-dir",join(profile,"browser")]
  const mcp = (name,args,env) => [
    "[mcp_servers."+name+"]","command = "+json(node),"args = "+json(args),"startup_timeout_sec = 30",
    'default_tools_approval_mode = "prompt"',"[mcp_servers."+name+".env]",
    ...Object.entries(env).map(([k,v])=>k+" = "+json(v))
  ]
  const toml = [
    'model_provider = "qcode"','model = "claude-opus-5-5"','model_reasoning_effort = "medium"',
    'cli_auth_credentials_store = "file"','approval_policy = "on-request"','sandbox_mode = "workspace-write"',
    'web_search = "disabled"',"model_catalog_json = "+json(modelFile),
    '[windows]','sandbox = "unelevated"',
    '[model_providers.qcode]','name = "qCode"',"base_url = "+json(base),
    'wire_api = "responses"','requires_openai_auth = true','supports_websockets = false',
    '[plugins."codex-app-tools@openai-bundled"]','enabled = false',
    '[plugins."computer-use@openai-bundled"]','enabled = false',
    ...mcp("quiet_computer",[join(quiet,"server.mjs")],{DOTNET_ROOT_X64:join(bin,"dotnet"),DOTNET_MULTILEVEL_LOOKUP:"0",QUIET_COMPUTER_STATE:join(profile,"desktop")}),
    ...mcp("quiet_web",[...web,"--headless","--isolated","--executable-path",join(bin,"browser","chrome-headless-shell.exe")],{}),
    ...mcp("quiet_browser",[...web,"--extension","--background","--no-tab-group"],{})
  ]
  writeFileSync(join(cli,"config.toml"),toml.join("\n")+"\n")
  return {home,workspace,cli}
}
