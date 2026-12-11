import { readFileSync, statSync } from "node:fs"
import { dirname, join, win32 } from "node:path"

/** Find the global npm store behind the batch file we actually launch. A
 * different global npm on PATH can legitimately use a different prefix. */
export function windowsNpmPrefix(shim: string, binName: string, packageName: string): string | undefined {
  if (!packageName || !/\.(?:cmd|bat)$/i.test(shim)) return
  if (process.env.COGPIT_VERIFIED_UPDATE_ADAPTER && process.env.COGPIT_VERIFIED_UPDATE_SHIM &&
      win32.relative(shim, process.env.COGPIT_VERIFIED_UPDATE_ADAPTER) === "") {
    shim = process.env.COGPIT_VERIFIED_UPDATE_SHIM
  }
  const packageDir = `node_modules/${packageName}/`.toLowerCase()
  try {
    if (statSync(shim).size > 64 * 1024) return
    const script = readFileSync(shim, "utf8")
    const normalized = script.replaceAll("\\", "/").toLowerCase()
    let prefix: string | undefined
    const npmShim = normalized.split(/\r?\n/).some(line =>
      !/^\s*(?:rem\b|::)/.test(line) && /%\*\s*$/.test(line) &&
      [`%dp0%/${packageDir}`, `%~dp0${packageDir}`].some(marker => line.includes(marker)))
    if (npmShim) {
      prefix = dirname(shim)
    } else {
      // Some launchers set the environment and call the native package binary
      // directly. Only inspect the literal command that forwards the arguments.
      const invocations = [...script.matchAll(/^\s*@?(?:call\s+)?"([A-Z]:[\\/][^"%\r\n]+\.exe)"[^\r\n]*%\*\s*$/gim)]
      if (invocations.length !== 1) return
      const target = win32.normalize(invocations[0][1])
      const at = target.replaceAll("\\", "/").toLowerCase().indexOf(`/${packageDir}`)
      if (at < 0 || win32.basename(target).toLowerCase() !== `${binName.toLowerCase()}.exe`
        || !statSync(target).isFile()) return
      prefix = target.slice(0, at)
    }
    const manifest = JSON.parse(readFileSync(join(prefix, "node_modules", packageName, "package.json"), "utf8"))
    if (manifest.name === packageName) return prefix
  } catch {
    // A missing target or a launcher with an unfamiliar layout proves no ownership.
  }
}
