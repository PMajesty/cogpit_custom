import { createRequire } from "node:module"
import type { DatabaseSync } from "node:sqlite"

export type SqliteDatabase = Pick<DatabaseSync, "exec" | "prepare" | "close">
const require = createRequire(import.meta.url)

export function openDatabase(path: string, { readOnly = false } = {}): SqliteDatabase {
  const bun = Boolean(process.versions.bun)
  const Database = bun ? require("bun:sqlite").Database : require("node:sqlite").DatabaseSync
  return readOnly ? new Database(path, bun ? { readonly: true } : { readOnly: true }) : new Database(path)
}
