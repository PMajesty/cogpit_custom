import { syncAccountGoal } from "./accountSwitchGoal"
import { openDatabase, type SqliteDatabase } from "../orchestration/database"
import { createWriteStream, existsSync } from "node:fs"
import { pipeline } from "node:stream/promises"
import { isCompressedTranscript, transcriptReadStream, uncompressedTranscriptName } from "./transcriptFile"
import { randomUUID } from "node:crypto"
import { link, mkdir, realpath, rename, stat, unlink } from "node:fs/promises"
import { dirname, join, relative } from "node:path"
import { orchestrationStore } from "../orchestration/storage"
import { instanceDirName, instanceSessionId, splitInstanceSessionId } from "../../shared/session/instances"
import type { NativeBinding } from "../../shared/contracts/orchestration"
import { OrchestrationError } from "../orchestration/store"
import { isWithinDir } from "../pathSafety"
import { canonicalPathWithin } from "./containment"
import { readCodexSessionIdentity } from "./codexMetadata"
import { storeForDirName, storeForPath } from "./index"

function nativePath(path: string) {
  return path.startsWith("\\\\?\\UNC\\") ? "\\\\" + path.slice(8) : path.startsWith("\\\\?\\") ? path.slice(4) : path
}

async function sameFile(a: string, b: string) {
  const [left, right] = await Promise.all([stat(a, { bigint: true }), stat(b, { bigint: true })])
  return left.dev === right.dev && left.ino === right.ino
}

async function attachSegment(targetRoot: string, name: string, sourcePath: string) {
  const home = await realpath(dirname(targetRoot))
  let folder = targetRoot
  for (const segment of ["", ...name.split("/").slice(0, -1)]) {
    folder = join(folder, segment)
    try { await mkdir(folder) } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error }
    if (!isWithinDir(home, await realpath(folder))) throw new OrchestrationError(409, "Invalid account history directory")
  }
  const destination = join(targetRoot, name)
  try { await link(await realpath(sourcePath), destination) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EXDEV") throw new OrchestrationError(409, "These accounts store history on different drives")
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
    if (await canonicalPathWithin(targetRoot, destination) !== name || !await sameFile(sourcePath, destination))
      throw new OrchestrationError(409, "This account already has a different history for this thread")
  }
}

export async function currentAccountRollout(source: NativeBinding) {
  if (source.agent !== "codex") return source.filePath
  let path = source.filePath
  const root = storeForPath(path)?.sessionsRoot()
  // The filename index can point to the first segment of a continued thread.
  // Codex records its current rollout in the owning account's thread table.
  if (root && source.nativeSessionId) {
    let db: SqliteDatabase | undefined
    try {
      db = openDatabase(join(dirname(root), "state_5.sqlite"), { readOnly: true })
      const row = db.prepare("SELECT rollout_path FROM threads WHERE id=?").get(source.nativeSessionId)
      const indexed = typeof row?.rollout_path === "string" ? nativePath(row.rollout_path) : null
      if (indexed && path && !relative(path, indexed)) return path
      if (indexed && await canonicalPathWithin(root, indexed) && (await readCodexSessionIdentity(indexed))?.sessionId === source.nativeSessionId) path = indexed
    } catch { /* Older profiles may not have a native thread index. */ }
    finally { db?.close() }
  }
  return path
}

export function switchedAccountBinding(agent: NativeBinding["agent"], sessionId: string) {
  const { instanceId, nativeId } = splitInstanceSessionId(sessionId)
  const store = orchestrationStore()
  const conversation = store.findConversation({ hostId: "local", agent, instanceId, sessionId, nativeSessionId: nativeId })
  if (!conversation || conversation.revision <= 1) return null
  const current = conversation.binding
  if (current.agent !== agent || current.nativeSessionId !== nativeId) return null
  if (current.instanceId !== instanceId) return current
  return store.switchedAccounts(agent).some(chat => chat.binding.sessionId === current.sessionId) ? current : null
}

export async function accountThreadAddress(binding: NativeBinding) {
  const file = await currentAccountRollout(binding)
  const owner = storeForPath(file)
  const address = file && owner && await owner.sessionAddress(file)
  if (!file || !address || (await owner?.readIdentity(file))?.sessionId !== binding.sessionId)
    throw new OrchestrationError(404, "Switched thread history unavailable")
  return address
}

export async function accountSwitchHistory(source: NativeBinding, instanceId: string) {
  const storedPath = await currentAccountRollout(source)
  const path = storedPath && uncompressedTranscriptName(storedPath)
  const sourceStore = storeForPath(storedPath)
  const root = sourceStore?.sessionsRoot()
  const storedName = storedPath && root && await canonicalPathWithin(root, storedPath)
  const name = storedName && uncompressedTranscriptName(storedName)
  if (!root || !sourceStore?.listThreadRollouts || (sourceStore.instanceId ?? "default") !== source.instanceId || !name || !storedPath || !path || !/^\d{4}\/\d{2}\/\d{2}\/rollout-[^/]+\.jsonl$/i.test(name)) {
    throw new OrchestrationError(409, "The native conversation history is unavailable")
  }
  const identity = await readCodexSessionIdentity(storedPath)
  if (!identity?.cwd || identity.sessionId !== source.nativeSessionId) throw new OrchestrationError(409, "The history does not match this thread")
  const dirName = instanceDirName(instanceId, sourceStore.descriptor.dirName.encode(identity.cwd))
  const target = storeForDirName(dirName)
  const targetRoot = target.sessionsRoot()
  if (!targetRoot || !target.listThreadRollouts || target.kind !== source.agent) throw new OrchestrationError(409, "Account history is unavailable")
  const sessionId = instanceSessionId(instanceId, identity.sessionId)
  const filePath = join(targetRoot, name)
  const binding = { ...source, instanceId, sessionId, filePath, cwd: identity.cwd }
  const sourceSegments = sourceStore.listThreadRollouts
  const targetSegments = target.listThreadRollouts
  return {
    binding, dirName, fileName: name,
    syncGoal: (previouslyBound: boolean) => syncAccountGoal(dirname(root), dirname(targetRoot), identity.sessionId, previouslyBound),
    async attach(previouslyBound = false) {
      // A paginated continuation resolves its base by the original rollout name.
      // Codex writes to plain rollouts. Publish a complete decompressed file
      // before sharing its inode; keep the original compressed history intact.
      if (isCompressedTranscript(storedPath) && !existsSync(path)) {
        const temporary = path + "." + randomUUID() + ".partial"
        try {
          await pipeline(transcriptReadStream(storedPath), createWriteStream(temporary, { flags: "wx", mode: 0o600 }))
          try { await link(temporary, path) } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error }
        } finally { await unlink(temporary).catch(error => { if (error.code !== "ENOENT") throw error }) }
      }
      if (await canonicalPathWithin(root, path) !== name || (await readCodexSessionIdentity(path))?.sessionId !== identity.sessionId)
        throw new OrchestrationError(409, "The active history changed during the switch")
      const segments = new Map<string, string>([[name, path]])
      for (const segment of await sourceSegments(identity.sessionId)) {
        const relative = await canonicalPathWithin(root, segment)
        if (!relative || !/^\d{4}\/\d{2}\/\d{2}\/rollout-[^/]+\.jsonl(?:\.zst)?$/i.test(relative)) throw new OrchestrationError(409, "Invalid history segment")
        segments.set(relative, segment)
      }
      const misplaced: Array<{ original: string; destination: string }> = []
      for (const segment of await targetSegments(identity.sessionId)) {
        const relative = await canonicalPathWithin(targetRoot, segment)
        const original = relative && segments.get(relative)
        if (original && await sameFile(original, segment)) continue
        // An older switch linked the continuation over its own base. Only replace
        // a verified second hard link to the current file, never independent data.
        if (previouslyBound && original && relative !== name && await sameFile(path, segment)) {
          misplaced.push({ original, destination: segment })
        } else throw new OrchestrationError(409, "This account already has a different history for this thread")
      }
      await mkdir(dirname(targetRoot), { recursive: true })
      for (const { original, destination } of misplaced) {
        const temporary = destination + "." + randomUUID() + ".link"
        await link(original, temporary)
        try {
          if (!await sameFile(path, destination)) throw new OrchestrationError(409, "Account history changed during the switch")
          await rename(temporary, destination)
        } finally { await unlink(temporary).catch(error => { if (error.code !== "ENOENT") throw error }) }
      }
      for (const [segmentName, segment] of segments) await attachSegment(targetRoot, segmentName, segment)

      // An account last used before a continuation may still index its base.
      const indexPath = join(dirname(targetRoot), "state_5.sqlite")
      if (!existsSync(indexPath)) return
      const index = openDatabase(indexPath)
      try {
        const row = index.prepare("SELECT rollout_path FROM threads WHERE id=?").get(identity.sessionId)
        if (typeof row?.rollout_path !== "string") return
        const indexed = nativePath(row.rollout_path)
        if (!relative(filePath, indexed)) return
        const indexedName = await canonicalPathWithin(targetRoot, indexed)
        const wasCompressed = indexedName && uncompressedTranscriptName(indexedName) === name && isCompressedTranscript(indexedName)
        if (!wasCompressed && (!indexedName || !segments.has(indexedName) || !await sameFile(segments.get(indexedName)!, indexed)))
          throw new OrchestrationError(409, "Selected account indexes a different thread history")
        index.prepare("UPDATE threads SET rollout_path=? WHERE id=? AND rollout_path=?").run(filePath, identity.sessionId, row.rollout_path)
      } finally { index.close() }
    },
  }
}
