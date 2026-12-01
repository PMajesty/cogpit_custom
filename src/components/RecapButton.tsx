import { useRef, useState } from "react"
import { History, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { jsonFetch } from "@/lib/auth"

export function RecapButton({ dirName, fileName }: { dirName: string; fileName: string }) {
  const [recap, setRecap] = useState<{ text: string; partial?: boolean; asOf: string }>()
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)
  const pending = useRef(false)
  async function load() {
    if (pending.current) return
    pending.current = true
    setLoading(true)
    setError("")
    try {
      const response = await jsonFetch("/api/session-recap", { dirName, fileName })
      if (!response.ok) throw new Error()
      const { text, partial } = await response.json()
      setRecap({ text, partial, asOf: new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) })
    } catch { setError("Couldn’t get a recap. Check your CLI sign-in and try again.") }
    finally { pending.current = false; setLoading(false) }
  }
  return <Popover onOpenChange={open => { if (open && !recap && !error) void load() }}>
    <PopoverTrigger render={<Button type="button" variant="ghost" size="xs" />} aria-label="Catch me up" title="Private recap of the past hour · uses your CLI allowance">
      <History /><span className="hidden xl:inline">Catch me up</span>
    </PopoverTrigger>
    <PopoverContent side="top" className="w-80 max-w-[90vw] space-y-2 p-3 text-sm">
      <div className="flex items-center justify-between"><strong>Past hour{recap && !loading && <span className="ml-1 font-normal text-muted-foreground">· {recap.asOf}</span>}</strong>
        <span className="text-xs text-muted-foreground">Only you</span></div>
      <div aria-live="polite">
        {loading && <p>Reading recent activity…</p>}
        {error && <p>{error}</p>}
        {!loading && recap && <p>{recap.text}</p>}
        {!loading && recap?.partial && <small>Based on the most recent portion of this busy hour.</small>}
      </div>
      {!loading && (error || recap) && <Button variant="ghost" size="xs" onClick={load}><RefreshCw />{error ? "Try again" : "Refresh"}</Button>}
    </PopoverContent>
  </Popover>
}
