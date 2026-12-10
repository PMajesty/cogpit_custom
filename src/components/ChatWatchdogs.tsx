import { AlarmClock } from "lucide-react"
import { notifyWatchdogsChanged, useWatchdogList } from "@/hooks/useWatchdogList"
import { useState } from "react"
import type { ChatWatchdog } from "../../shared/contracts/watchdogs"
import { authFetch } from "@/lib/auth"
import { Button } from "./ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog"
import { Input } from "./ui/input"
import { Textarea } from "./ui/textarea"

export function ChatWatchdogs({ sessionId }: { sessionId: string }) {
  return <Dialog>
    <DialogTrigger render={<Button type="button" variant="ghost" size="icon-xs" aria-label="Manage watchdogs" title="Manage watchdogs" />}>
      <AlarmClock aria-hidden="true" />
    </DialogTrigger>
    <DialogContent><WatchdogSettings sessionId={sessionId} /></DialogContent>
  </Dialog>
}

function WatchdogSettings({ sessionId }: { sessionId: string }) {
  const url = "/api/chat-watchdogs?sessionId=" + encodeURIComponent(sessionId)
  const { items, error: loadError } = useWatchdogList<ChatWatchdog>(url)
  const [minutes, setMinutes] = useState("180")
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  async function update(body: Record<string, unknown>) {
    setBusy(true)
    setError("")
    try {
      const response = await authFetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.error || "Could not load watchdogs")
      notifyWatchdogsChanged()
      if (body?.action === "add") setMessage("")
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load watchdogs")
    } finally { setBusy(false) }
  }
  return <>
      <DialogHeader><DialogTitle>Chat watchdogs</DialogTitle><DialogDescription>Send a recurring instruction to this chat while Cogpit is running.</DialogDescription></DialogHeader>
      {items === null && !loadError && <p role="status" className="text-sm text-muted-foreground">Loading watchdogs…</p>}
      <ul className="max-h-52 space-y-3 overflow-auto">{items?.map(item => <li key={item.id}>
        <p className="whitespace-pre-wrap break-words">{item.message}</p>
        <div className="flex items-center justify-between gap-2"><small>Every {item.minutes} min{item.nextDueAt && ` · Next ${new Date(item.nextDueAt).toLocaleString()}`}{item.latest && ` · Last: ${item.latest.state}`}</small>
          <Button size="xs" variant="outline" disabled={busy} onClick={() => void update({ action: "remove", id: item.id })}>Remove</Button></div>
        {item.latest?.reason && <small>{item.latest.reason}</small>}
      </li>)}</ul>
      <form className="grid gap-3" onSubmit={event => { event.preventDefault(); if (!busy) void update({ action: "add", minutes: Number(minutes), message }) }}>
        <label>Repeat every (minutes)<Input required type="number" min={1} max={525600} step={1} value={minutes} onChange={event => setMinutes(event.target.value)} /></label>
        <label>Instruction<Textarea required maxLength={16000} value={message} onChange={event => setMessage(event.target.value)} /></label>
        <Button type="submit" disabled={busy || !message.trim()}>Add watchdog</Button>
      </form>
      {(error || loadError) && <p role="alert">{error || loadError}</p>}

  </>
}
