import { instanceSessionId, splitInstanceSessionId } from "../../shared/session/instances"
import { storeForPath } from "."

/** Continuation filenames can name an alias; runtimes use the identity in the header. */
export async function runtimeSessionId(filePath: string | null, fallback: string): Promise<string> {
  if (!filePath) return fallback
  const identity = await storeForPath(filePath)?.readIdentity?.(filePath).catch(() => null)
  if (!identity?.sessionId) return fallback
  // Instance stores already qualify the header ID. Keep the requested account when resolving a filename alias.
  const { instanceId } = splitInstanceSessionId(fallback)
  const { nativeId } = splitInstanceSessionId(identity.sessionId)
  return instanceSessionId(instanceId, nativeId)
}
