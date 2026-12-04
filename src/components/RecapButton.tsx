import { useRef, useState } from "react"
import { History, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { jsonFetch } from "@/lib/auth"
import { recapPeriods, type RecapMinutes } from "../../shared/contracts/activityRecap"

interface Recap { text: string; partial?: boolean; asOf: string }
interface PeriodState { recap?: Recap; error?: string; loading: boolean }

export function RecapButton({ dirName, fileName, waitingForYou = false }: { dirName: string; fileName: string; waitingForYou?: boolean }) {
  const [minutes, setMinutes] = useState<RecapMinutes | null>(null)
  const [records, setRecords] = useState<Partial<Record<RecapMinutes, PeriodState>>>({})
  const pending = useRef(new Set<RecapMinutes>())
  const { recap, error, loading } = minutes === null ? {} : records[minutes] ?? {}

  async function load(period: RecapMinutes, refresh = false) {
    if (pending.current.has(period) || (!refresh && records[period])) return
    pending.current.add(period)
    setRecords(old => ({ ...old, [period]: { recap: old[period]?.recap, loading: true } }))
    try {
      const response = await jsonFetch("/api/session-recap", { dirName, fileName, periodMinutes: period })
      if (!response.ok) throw new Error()
      const { text, partial } = await response.json()
      const asOf = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
      setRecords(old => ({ ...old, [period]: { recap: { text, partial, asOf }, loading: false } }))
    } catch {
      setRecords(old => ({ ...old, [period]: { recap: old[period]?.recap, error: "Couldn’t get a recap. Try again.", loading: false } }))
    } finally { pending.current.delete(period) }
  }
  return <Popover>
    <PopoverTrigger render={<Button type="button" variant="ghost" size="xs" />} aria-label="Catch me up" title="Catch me up · uses your CLI allowance">
      <History /><span className="composer-setting-label hidden xl:inline">Catch me up</span>
    </PopoverTrigger>
    <PopoverContent side="top" className="w-80 max-w-[90vw] space-y-3 p-3 text-sm">
      <div className="flex items-baseline justify-between"><strong>Catch me up</strong>
        {recap && <span className="text-xs text-muted-foreground">Updated {recap.asOf}</span>}
      </div>
      <div role="group" aria-label="Recap period" className="grid grid-cols-4 gap-0.5 rounded-lg bg-background p-1">
        {recapPeriods.map(period => <Button key={period.minutes} type="button" size="xs" variant={minutes === period.minutes ? "secondary" : "ghost"}
          aria-pressed={minutes === period.minutes} aria-label={period.description} onClick={() => { setMinutes(period.minutes); void load(period.minutes) }}>
          {period.label}
        </Button>)}
      </div>
      {waitingForYou && <p className="rounded-md bg-warning/10 px-2.5 py-1.5 text-xs text-warning">This chat is waiting for your input.</p>}
      <div aria-live="polite" className="space-y-2 leading-relaxed">
        {minutes === null && <p className="text-muted-foreground">Choose how far back to summarize.</p>}
        {loading && <p className="text-muted-foreground">{recap ? "Updating…" : "Reading recent activity…"}</p>}
        {recap?.text.trim().split(/\r?\n\s*\n/).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        {recap?.partial && <small>Based on the latest part of this period.</small>}
        {error && <p>{error}</p>}
      </div>
      {minutes !== null && !loading && (error || recap) && <Button variant="ghost" size="xs" onClick={() => void load(minutes, true)}><RefreshCw />{error ? "Try again" : "Refresh"}</Button>}
    </PopoverContent>
  </Popover>
}
