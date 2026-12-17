import { useEffect, useRef, useState } from "react"
import { curiosityLevel, curiosityLevels, type CuriosityLevel } from "../../shared/curiousMode"
import { authFetch } from "@/lib/auth"
import { cn } from "@/lib/utils"
import { curiousChanged, curiosityStyles } from "@/lib/chatModeStatus"
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

type Props = {
  sessionId?: string
  level?: CuriosityLevel
  onChange?: (level: CuriosityLevel) => void
  disabled?: boolean
}

const descriptions = {
  off: "Use the usual approach.",
  curious: "Notice useful clues as you go.",
  deep: "Rethink the problem and test a promising alternative.",
  max: "Explore unexpected directions for their own sake. This can take much longer.",
}

async function readLevel(response: Response) {
  if (!response.ok) throw new Error()
  const data = await response.json()
  const level = curiosityLevel(data.level ?? data.enabled)
  if (!level) throw new Error()
  return level
}

function LevelIcon({ level }: { level: CuriosityLevel }) {
  const { icon: Icon, color } = curiosityStyles[level]
  return <span aria-hidden="true" className={cn("flex flex-col items-center gap-0.5", color)}>
    <Icon className={cn("size-4", level === "max" && "motion-safe:transition-transform motion-safe:group-hover:rotate-45 motion-safe:duration-500")} />
    {level !== "off" && <span className="flex gap-0.5">
      {[1, 2, 3].map(n => <span key={n} className={cn("h-0.5 w-1 rounded-full bg-current", n > curiosityLevels.indexOf(level) && "opacity-25")} />)}
    </span>}
  </span>
}

export function CuriousModeButton({ sessionId, level = "off", onChange, disabled }: Props) {
  const [stored, setStored] = useState<CuriosityLevel | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const pending = useRef(false)
  const confirmed = useRef<CuriosityLevel>("off")
  const generation = useRef(0)
  const url = sessionId ? "/api/curious-mode/" + encodeURIComponent(sessionId) : null
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    async function refresh() {
      if (pending.current) return
      const token = ++generation.current
      try {
        const next = await readLevel(await authFetch(url!, { signal: controller.signal, background: true }))
        if (!controller.signal.aborted && generation.current === token) {
          if (next !== confirmed.current) window.dispatchEvent(new Event(curiousChanged))
          confirmed.current = next
          setStored(next)
          setError("")
        }
      } catch {
        if (!controller.signal.aborted && generation.current === token) setError("Could not read Curiosity")
      }
    }
    void refresh()
    window.addEventListener("focus", refresh)
    return () => { controller.abort(); window.removeEventListener("focus", refresh) }
  }, [url])
  const active = url ? stored : level
  async function select(next: CuriosityLevel) {
    if (pending.current || active === null || next === active) return
    if (!url) { onChange?.(next); return }
    ++generation.current
    pending.current = true
    setSaving(true)
    try {
      const response = await authFetch(url, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ level: next }),
      })
      confirmed.current = await readLevel(response)
      setStored(confirmed.current)
      window.dispatchEvent(new Event(curiousChanged))
      setError("")
    } catch { setError("Could not change Curiosity") }
    finally { pending.current = false; setSaving(false) }
  }
  const current = active ?? "off"
  const title = `Curiosity · ${active === null ? "Loading" : curiosityStyles[current].label}`
  return <span className="inline-flex items-center gap-1">
    <DropdownMenu>
      <DropdownMenuTrigger type="button" aria-label={title} title={title}
        className={cn("group inline-flex size-7 items-center justify-center rounded-md hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
          current !== "off" && curiosityStyles[current].tint)}
        disabled={disabled || saving || active === null}>
        <LevelIcon level={current} />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" sideOffset={8} align="center" className="w-80 max-w-[calc(100vw-1rem)] rounded-xl p-1.5 shadow-xl">
        <div className="flex items-center justify-between px-2.5 py-2">
          <span className="text-sm font-semibold">Curiosity</span>
          <span className="text-xs text-muted-foreground">This chat</span>
        </div>
        <DropdownMenuRadioGroup aria-label="Curiosity" value={current} onValueChange={value => void select(value)}>
          {curiosityLevels.map(option => {
            const { label, tint } = curiosityStyles[option]
            return <DropdownMenuRadioItem key={option} value={option}
              className={cn("group cursor-pointer gap-3 rounded-lg py-2.5 pr-8 pl-2.5 data-highlighted:bg-accent", option === current && "bg-muted/60")}>
              <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", tint)}>
                <LevelIcon level={option} />
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="font-medium">{label}</span>
                <span className="text-xs leading-relaxed text-muted-foreground">{descriptions[option]}</span>
              </span>
            </DropdownMenuRadioItem>
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
    {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
  </span>
}
