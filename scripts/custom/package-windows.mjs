// Replace the stock renderer and workers as a unit. Hashed asset names change on every build.
import { createPackage, extractAll, extractFile } from "@electron/asar"
import { existsSync } from "node:fs"
import { access, constants, copyFile, cp, mkdir, mkdtemp, rename, rm } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../../", import.meta.url))
const version = "3.8.2"
const input = process.argv[2]
if (!input) throw new Error(`Pass the path to the stock Cogpit v${version} app.asar`)
const output = join(root, "artifacts/custom-build")
const backup = join(output, `app-stock-${version}.asar`)
const build = join(root, "out")
for (const entry of ["main/main.js", "main/server-worker.js", "renderer/index.html", "preload/preload.cjs"]) {
  await access(join(build, entry))
}
await mkdir(output, { recursive: true })
const stock = existsSync(backup) ? backup : input
const manifest = JSON.parse(extractFile(stock, "package.json").toString())
if (manifest.name !== "cogpit" || manifest.version !== version || manifest.main !== "out/main/main.js") {
  throw new Error(`Expected the stock Cogpit v${version} package at ${stock}`)
}
if (stock !== backup) await copyFile(input, backup, constants.COPYFILE_EXCL)

const temp = await mkdtemp(join(output, "staging-"))
try {
  const tree = join(temp, "package")
  extractAll(backup, tree)
  await rename(join(tree, "out"), join(temp, "stock-out"))
  await cp(build, join(tree, "out"), { recursive: true })
  const archive = join(temp, "custom-app.asar")
  await createPackage(tree, archive)
  await rename(archive, join(output, "custom-app.asar"))
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 3 })
}
console.log(`Custom package and stock backup in ${output}`)
