import { createRequire } from "node:module"
import type { DatabaseSync } from "node:sqlite"

export type SqliteDatabase = Pick<DatabaseSync, "exec" | "prepare" | "close">
const require = createRequire(import.meta.url)

export function openDatabase(path: string, { readOnly = false } = {}): SqliteDatabase {
  if (process.versions.bun) return new (require("bun:sqlite").Database)(path, { readonly: readOnly })
  return new (require("node:sqlite").DatabaseSync)(path, { readOnly })
}
