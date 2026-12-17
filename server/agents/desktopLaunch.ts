import { createHash } from "node:crypto"
import { readFileSync, statSync } from "node:fs"
import { join } from "node:path"

interface RuntimeFile {
  path: string
  size: number
  utcTicks: string
}
export interface LauncherSettings {
  proxy: string
  bypass: string
  noProxy: string
  codexHome: string
  imagePython: string
  bin: string
  transport: {
    stock: RuntimeFile
    local: RuntimeFile
    manifest: string
    version: string
    checksums: Record<string, string>
    adapter: string
  }
}

function matchesRuntime(file: RuntimeFile): boolean {
  const stat = statSync(file.path, { bigint: true })
  return stat.size === BigInt(file.size) && stat.mtimeNs / 100n + 116444736000000000n === BigInt(file.utcTicks)
}

function verifiedAdapter(transport: LauncherSettings["transport"]): boolean {
  try {
    return JSON.parse(readFileSync(transport.manifest, "utf8")).version === transport.version &&
      matchesRuntime(transport.stock) && matchesRuntime(transport.local) &&
      Object.entries(transport.checksums).every(([file, digest]) =>
        createHash("sha256").update(readFileSync(file)).digest("hex") === digest)
  } catch { return false }
}

/** Configure the packaged Windows CLI before the desktop starts its workers. */
export function configureAgentEnvironment(settings: LauncherSettings, env: NodeJS.ProcessEnv): void {
  Object.assign(env, {
    HTTP_PROXY: settings.proxy, HTTPS_PROXY: settings.proxy, ALL_PROXY: settings.proxy,
    NO_PROXY: settings.noProxy, CODEX_HOME: settings.codexHome, COGPIT_CODEX_SIDEBAR: "1",
    COGPIT_IMAGE_PYTHON: settings.imagePython,
  })
  delete env.CODEX_APP_TOOLS_PIPE_PATH
  delete env.COGPIT_PROVIDER_EXECUTABLE
  const paths = [settings.bin]
  delete env.COGPIT_VERIFIED_UPDATE_ADAPTER
  delete env.COGPIT_VERIFIED_UPDATE_SHIM
  if (verifiedAdapter(settings.transport)) {
    paths.unshift(settings.transport.adapter)
    env.COGPIT_VERIFIED_UPDATE_ADAPTER = join(settings.transport.adapter, "codex.cmd")
    env.COGPIT_VERIFIED_UPDATE_SHIM = join(settings.bin, "codex.cmd")
  }
  env.PATH = [...paths, env.PATH].join(";")
}
