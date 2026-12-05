import { randomUUID } from "node:crypto"
import { mkdirSync, readdirSync, unlinkSync, watch, writeFileSync } from "node:fs"
import { join } from "node:path"

const uuid = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}"
const ticket = new RegExp(`^(${uuid}|focus)\\.(${uuid})$`, "i")

// The shell may launch a normal-permission COM activator while the UI runs as
// administrator. Pass only a history ID; the existing worker owns the route.
export function postToastClick(profile: string, historyId: string | null): void {
  const dir = join(profile, "notification-clicks")
  mkdirSync(dir, { recursive: true })
  const name = `${historyId}.${randomUUID()}`
  writeFileSync(join(dir, ticket.test(name) ? name : `focus.${randomUUID()}`), "", { flag: "wx" })
}

export function watchToastClicks(profile: string, onClick: (id: string | null) => void): () => void {
  const dir = join(profile, "notification-clicks")
  mkdirSync(dir, { recursive: true })
  function take(name: string) {
    const match = ticket.exec(name)
    if (!match) return
    try { unlinkSync(join(dir, name)) } catch { return } // A duplicate filesystem event.
    onClick(match[1] === "focus" ? null : match[1])
  }
  const watcher = watch(dir, (_event, name) => {
    if (name) take(name)
    else readdirSync(dir).forEach(take)
  })
  readdirSync(dir).forEach(take)
  return () => watcher.close()
}
