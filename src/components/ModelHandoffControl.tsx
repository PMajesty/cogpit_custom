import { useEffect, useState } from "react"
import { ArrowRightLeft, Loader2 } from "lucide-react"
import { authFetch, jsonFetch } from "@/lib/auth"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { ModelHandoffStatus } from "../../shared/contracts/modelHandoff"
import { shortenModel } from "@/lib/format"
import { usePublishModelChanges } from "@/contexts/ModelHandoffContext"

export function ModelHandoffControl({ sessionId, canInteract }: { sessionId: string; canInteract: boolean }) {
  const [status, setStatus] = useState<ModelHandoffStatus | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [statusCheck, setStatusCheck] = useState(0)
  const endpoint = `/api/model-handoff/${encodeURIComponent(sessionId)}`
  const publishChanges = usePublishModelChanges()
  useEffect(() => {
    if (status) publishChanges?.(sessionId, status.modelChanges ?? [])
  }, [status, sessionId, publishChanges])
  useEffect(() => {
    if (busy) return
    let active = true
    let refreshing = false
    const controller = new AbortController()
    const refresh = async () => {
      if (document.hidden || refreshing) return
      refreshing = true
      try {
        const response = await authFetch(endpoint, { signal: controller.signal, background: true })
        if (response.ok) {
          const next = await response.json() as ModelHandoffStatus
          if (active) setStatus(previous => JSON.stringify(previous) === JSON.stringify(next) ? previous : next)
        }
      } catch { /* The next visible poll retries; no transcript reload. */ }
      finally { refreshing = false }
    }
    void refresh()
    const timer = setInterval(() => { void refresh() }, 3000)
    const accepted = (event: Event) => {
      if ((event as CustomEvent<{ sessionId?: string }>).detail?.sessionId === sessionId) void refresh()
    }
    const resumeVisible = () => { void refresh() }
    window.addEventListener("cogpit-command-accepted", accepted)
    document.addEventListener("visibilitychange", resumeVisible)
    return () => {
      active = false
      controller.abort()
      clearInterval(timer)
      window.removeEventListener("cogpit-command-accepted", accepted)
      document.removeEventListener("visibilitychange", resumeVisible)
    }
  }, [endpoint, sessionId, busy, statusCheck])
  async function change(body: unknown) {
    setBusy(true)
    setError("")
    try {
      const response = await jsonFetch(endpoint, body)
      const result = await response.json() as ModelHandoffStatus & { error?: string }
      if (!response.ok) throw new Error(result.error ?? result.message ?? "Model handoff failed")
      setStatus(result)
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
    finally { setBusy(false) }
  }
  if (status?.supported === false) return null
  const temporary = status?.phase === "temporary"
  const switching = status?.phase === "switching"
  const waiting = status?.phase === "waiting"
  const inHandoff = temporary || switching || waiting
  const ready = status?.enabled && status.phase === "ready"
  const label = !status ? "Loading" : !status.enabled ? "Off" : temporary ? `Using ${shortenModel(status.temporaryModel)}` : switching ? "Switching model" : waiting ? "Waiting for input" : ready ? "Ready" : status.phase === "error" ? "Needs attention" : status.phase === "stopped" ? "Stopped" : "Inactive this turn"
  return (
    <Popover modal={false} onOpenChange={open => { if (open) setStatusCheck(check => check + 1) }}>
      <PopoverTrigger render={<Button type="button" variant="ghost" size={inHandoff ? "xs" : "icon-xs"} aria-label={`Automatic handoff: ${label}`} title={`Automatic handoff: ${label}`} className={cn("text-muted-foreground", ready && "text-success", inHandoff && "text-warning", (error || status?.phase === "error") && "text-destructive")} />}>
        {switching ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowRightLeft className="size-3.5" />}
        {inHandoff && <span role="status" className="max-w-40 truncate">{label}</span>}
      </PopoverTrigger>
      <PopoverContent side="top" className="w-72 space-y-3 p-3 text-sm">
        <div>
          <div className="font-medium">Automatic handoff · {label}</div>
          <p className="mt-1 text-xs text-muted-foreground">
            {inHandoff ? `${switching ? "Switching to" : waiting ? "Paused on" : "Using"} ${shortenModel(status!.temporaryModel)}. Returns to ${shortenModel(status!.preferredModel ?? "")} after this segment.` : ready ? `Automatic handoff is active. Preferred model: ${shortenModel(status.preferredModel ?? "")}.` : !status ? "Checking this chat’s status…" : !status.enabled ? "Automatic switching is disabled for this chat." : status.phase === "stopped" ? status.message || "Automatic handoff was stopped for this turn." : "This turn started before automatic handoff connected. New turns connect automatically."}
          </p>
        </div>
        {(error || status?.phase === "error") && <p role="alert" className="text-xs text-destructive">{error || status?.message}</p>}
        {canInteract && status && <div className="flex flex-col gap-1">
          {status.preferredModel && !inHandoff && <Button variant="ghost" size="sm" disabled={busy} onClick={() => { void change({ action: "continue" }) }}>Continue with {status.temporaryModel}</Button>}
          {status.recoveryRequired && <Button variant="ghost" size="sm" disabled={busy} onClick={() => { void change({ action: "restore" }) }}>Restore preferred model</Button>}
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => { void change({ enabled: !status.enabled }) }}>{status.enabled ? "Disable automatic handoff" : "Enable automatic handoff"}</Button>
        </div>}
      </PopoverContent>
    </Popover>
  )
}
