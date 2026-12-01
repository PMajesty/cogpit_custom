import { useEffect, useState } from "react"
import { ArrowRightLeft } from "lucide-react"
import { authFetch, jsonFetch } from "@/lib/auth"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { ModelHandoffStatus } from "../../shared/contracts/modelHandoff"

export function ModelHandoffControl({ sessionId, canInteract }: { sessionId: string; canInteract: boolean }) {
  const [status, setStatus] = useState<ModelHandoffStatus | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [statusCheck, setStatusCheck] = useState(0)
  const endpoint = `/api/model-handoff/${encodeURIComponent(sessionId)}`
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
  const temporary = !!status && ["switching", "temporary", "waiting"].includes(status.phase)
  const ready = status?.enabled && status.phase === "ready"
  const label = !status ? "Loading" : !status.enabled ? "Off" : temporary ? "Temporary model active" : ready ? "Ready" : status.phase === "error" ? "Needs attention" : "Not ready"
  return (
    <Popover modal={false} onOpenChange={open => { if (open) setStatusCheck(check => check + 1) }}>
      <PopoverTrigger render={<Button type="button" variant="ghost" size="icon-xs" aria-label={`Automatic handoff: ${label}`} title={`Automatic handoff: ${label}`} className={cn("text-muted-foreground", ready && "text-success", temporary && "text-warning", (error || status?.phase === "error") && "text-destructive")} />}>
        <ArrowRightLeft className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent side="top" className="w-72 space-y-3 p-3 text-sm">
        <div>
          <div className="font-medium">Automatic handoff · {label}</div>
          <p className="mt-1 text-xs text-muted-foreground">
            {temporary ? `Using ${status?.temporaryModel}. Returns to ${status?.preferredModel} after this segment.` : ready ? `Armed for this chat. Returns to ${status.preferredModel} after temporary work.` : !status ? "Checking this chat’s status…" : status.enabled ? "Cogpit hasn’t confirmed readiness for this turn." : "Automatic switching is disabled for this chat."}
          </p>
        </div>
        {(error || status?.phase === "error") && <p role="alert" className="text-xs text-destructive">{error || status?.message}</p>}
        {canInteract && status && <div className="flex flex-col gap-1">
          {status.preferredModel && !temporary && <Button variant="ghost" size="sm" disabled={busy} onClick={() => { void change({ action: "continue" }) }}>Continue with {status.temporaryModel}</Button>}
          {status.recoveryRequired && <Button variant="ghost" size="sm" disabled={busy} onClick={() => { void change({ action: "restore" }) }}>Restore preferred model</Button>}
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => { void change({ enabled: !status.enabled }) }}>{status.enabled ? "Disable automatic handoff" : "Enable automatic handoff"}</Button>
        </div>}
      </PopoverContent>
    </Popover>
  )
}
