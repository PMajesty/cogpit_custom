import { createHash } from "node:crypto"
import { execFile } from "node:child_process"
import { createReadStream } from "node:fs"
import { access, copyFile, mkdir, readFile, realpath, rename, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { extname, isAbsolute, join, relative, resolve } from "node:path"
import { promisify } from "node:util"
import { getConfig, getDataRoot } from "../../config"
import { sendJson, type UseFn } from "../../http"

const run = promisify(execFile)
const mime: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".bmp": "image/bmp" }
const pending = new Map<string, Promise<void>>()
let queue = Promise.resolve()

export function withinRoot(path: string, root: string): boolean {
  const child = relative(resolve(root), resolve(path))
  return child === "" || (!child.startsWith("..") && !isAbsolute(child))
}

/** Local attachment snapshots: one bounded decoder at a time; no transcript-wide image scan. */
export function registerCodexAttachmentRoutes(use: UseFn): void {
  use("/api/codex-attachment", async (req, res, next) => {
    if (req.method !== "GET") return next()
    if (process.env.COGPIT_CODEX_SIDEBAR !== "1" || getConfig()?.networkAccess !== false) return sendJson(res, 403, { error: "Local attachments only" })
    if (req.headers["sec-fetch-site"] === "cross-site") return sendJson(res, 403, { error: "Same-origin only" })
    const url = new URL(req.url ?? "", "http://localhost")
    const path = url.searchParams.get("path") ?? ""
    const extension = extname(path).toLowerCase()
    if (!isAbsolute(path) || !mime[extension]) return sendJson(res, 400, { error: "Invalid image path" })
    try {
      const prefs = JSON.parse(await readFile(join(getDataRoot(), "codex-sidebar.json"), "utf8"))
      const roots: string[] = [homedir(), ...prefs.projects.map((project: { path: string }) => project.path)]
      if (!roots.some(root => withinRoot(path, root))) return sendJson(res, 403, { error: "Image outside local roots" })
      const directory = join(getDataRoot(), "attachments")
      const key = createHash("sha256").update(resolve(path).toLowerCase()).digest("hex")
      const original = join(directory, key + extension)
      const preview = join(directory, key + ".preview.webp")
      const full = url.searchParams.get("full") === "1"
      try { await access(full ? original : preview) } catch {
        let job = pending.get(key)
        if (!job) {
          job = queue.then(async () => {
            // Snapshot the attachment once, so Windows Temp cleanup cannot erase chat images.
            try { await access(original) } catch {
              const actual = await realpath(path)
              const actualRoots = await Promise.all(roots.map(root => realpath(root).catch(() => resolve(root))))
              if (!actualRoots.some(root => withinRoot(actual, root))) throw new Error("Image outside local roots")
              const info = await stat(actual)
              if (!info.isFile() || info.size > 64 * 1024 * 1024) throw new Error("Image exceeds 64 MB")
              await mkdir(directory, { recursive: true })
              await copyFile(actual, original + ".tmp")
              await rename(original + ".tmp", original)
            }
            await run(process.env.COGPIT_IMAGE_PYTHON ?? "C:/Python314/python.exe", [join(process.env.LOCALAPPDATA ?? "", "Cogpit", "make_thumbnail.py"), original, preview], { windowsHide: true, timeout: 30_000, maxBuffer: 4096 })
          }).finally(() => { pending.delete(key) })
          pending.set(key, job)
          queue = job.catch(() => {})
        }
        await job
      }
      const file = full ? original : preview
      const info = await stat(file)
      res.setHeader("Content-Type", full ? mime[extension] : "image/webp")
      res.setHeader("Content-Length", info.size)
      res.setHeader("Cache-Control", "private, max-age=31536000, immutable")
      res.setHeader("X-Content-Type-Options", "nosniff")
      createReadStream(file).on("error", () => res.destroy()).pipe(res)
    } catch { sendJson(res, 404, { error: "Image unavailable" }) }
  })
}
