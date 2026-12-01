import { instanceSessionId, splitInstanceSessionId } from "../../shared/session/instances"
import { storeForPath } from "."

/** Continuation filenames can name an alias; runtimes use the identity in the header. */
export async function runtimeSessionId(filePath: string | null, fallback: string): Promise<string> {
  if (!filePath) return fallback
  const identity = await storeForPath(filePath)?.readIdentity?.(filePath).catch(() => null)
  return identity?.sessionId ? instanceSessionId(splitInstanceSessionId(fallback).instanceId, identity.sessionId) : fallback
}
