import { useEffect, useRef, useState } from "react"
import { Compass } from "lucide-react"
import { authFetch } from "@/lib/auth"
import { cn } from "@/lib/utils"
import { curiousChanged, curiousColor } from "@/lib/chatModeStatus"

type Props = { sessionId?: string; enabled?: boolean; onChange?: (value: boolean) => void; disabled?: boolean }

export function CuriousModeButton({ sessionId, enabled, onChange, disabled }: Props) {
  const [stored, setStored] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const pending = useRef(false)
  const confirmed = useRef<boolean | null>(null)
  const generation = useRef(0)
  const url = sessionId ? "/api/curious-mode/" + encodeURIComponent(sessionId) : null
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    async function refresh() {
      if (pending.current) return
      const token = ++generation.current
      try {
        const response = await authFetch(url!, { signal: controller.signal, background: true })
        if (!response.ok) throw new Error("Could not read Curious mode")
        const data = await response.json() as { enabled: boolean }
        if (!controller.signal.aborted && generation.current === token) {
          if (data.enabled !== (confirmed.current ?? false)) window.dispatchEvent(new Event(curiousChanged))
          confirmed.current = data.enabled
          setStored(data.enabled)
          setError("")
        }
      } catch {
        if (!controller.signal.aborted && generation.current === token) setError("Could not read Curious mode")
      }
    }
    void refresh()
    window.addEventListener("focus", refresh)
    return () => { controller.abort(); window.removeEventListener("focus", refresh) }
  }, [url])
  const active = url ? stored : enabled ?? false
  async function toggle() {
    if (pending.current || active === null) return
    if (!url) { onChange?.(!active); return }
    ++generation.current
    pending.current = true
    setSaving(true)
    try {
      const response = await authFetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: !active }) })
      if (!response.ok) throw new Error()
      confirmed.current = (await response.json() as { enabled: boolean }).enabled
      setStored(confirmed.current)
      window.dispatchEvent(new Event(curiousChanged))
      setError("")
    } catch { setError("Could not change Curious mode") }
    finally { pending.current = false; setSaving(false) }
  }
  return <span className="inline-flex items-center gap-1">
    <button type="button" aria-pressed={active === true} aria-label="Curious mode" title={active ? "Curious mode · on" : "Curious mode · off"}
      className={cn("inline-flex size-7 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50", active ? [curiousColor, "bg-violet-500/15 hover:bg-violet-500/25"] : "text-muted-foreground hover:bg-accent")}
      disabled={disabled || saving || active === null} onClick={() => void toggle()}>
      <Compass aria-hidden="true" className="size-3.5" />
    </button>
    {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
  </span>
}
