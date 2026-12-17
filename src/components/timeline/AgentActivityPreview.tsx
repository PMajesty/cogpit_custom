import { useEffect, useState } from "react"
import { authFetch } from "@/lib/auth"
import { agentKindForDirName } from "@/lib/agents"
import { tailText, type SessionAddress, type TailResponse } from "@/lib/sessionLoader"
import { formatFor } from "../../../shared/session/agents"
import { getToolPresentation } from "../../../shared/session/toolSummary"
import { RESULT_PROJECTION } from "../../../shared/contracts/toolResults"
import { Button } from "@/components/ui/button"

function recentActivity(page: TailResponse, dirName: string) {
  const format = formatFor(agentKindForDirName(dirName))
  const turn = format.parse(tailText(page, dirName)).turns.at(-1)
  const rows: { label: string; text: string }[] = []
  for (const block of turn?.contentBlocks ?? []) {
    if (block.kind === "thinking") {
      for (const part of block.blocks) {
        if (part.providerSummary) rows.push({ label: "Reasoning summary", text: part.thinking })
      }
    } else if (block.kind === "text") {
      rows.push({ label: "Message", text: block.text.join("\n") })
    } else if (block.kind === "tool_calls") {
      for (const call of block.toolCalls) {
        const { label, summary } = getToolPresentation(call)
        rows.push({ label, text: summary })
      }
    }
  }
  return rows.slice(-20)
}

export function AgentActivityPreview({ dirName, fileName, running, returned }: SessionAddress & { running: boolean; returned?: string }) {
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<ReturnType<typeof recentActivity> | null>()
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout> | undefined
    async function read() {
      try {
        const url = `/api/sessions/${encodeURIComponent(dirName)}/${encodeURIComponent(fileName)}?tail=1&unit=turns&projection=${RESULT_PROJECTION}`
        const response = await authFetch(url, { signal, background: true })
        if (!response.ok) throw new Error("Transcript unavailable")
        const page: TailResponse = await response.json()
        if (!signal.aborted) setRows(recentActivity(page, dirName))
      } catch {
        if (!signal.aborted) setRows(null)
      }
      if (running && !signal.aborted) timer = setTimeout(read, 5000)
    }
    void read()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [open, running, dirName, fileName])

  const last = rows?.at(-1)
  const visible = last?.label === "Message" && last.text === returned ? rows?.slice(0, -1) : rows
  return <div className="min-w-0">
    <Button size="xs" variant="ghost" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      {open ? "Hide activity" : "Recent activity"}
    </Button>
    {open && <div role="region" aria-label="Recent subagent activity" tabIndex={0}
      className="max-h-64 space-y-2 overflow-auto overscroll-contain rounded-md bg-muted/30 p-2 text-xs leading-5">
      {visible === undefined ? "Loading…" : visible === null ? "Transcript unavailable. Reopen to retry." :
        !visible.length ? "No other activity recorded yet." : visible.map(({ label, text }, index) => (
          <p key={index} className="whitespace-pre-wrap wrap-anywhere">
            <span className="mr-2 font-medium text-muted-foreground">{label}</span>{text}
          </p>
        ))}
    </div>}
  </div>
}
