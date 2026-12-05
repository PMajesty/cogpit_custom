import { useState } from "react"
import { ChevronRight, GitFork } from "lucide-react"
import { CrewStateIcon } from "@/components/crew/CrewStateIcon"
import { MemberStatusButton } from "@/components/board/StatusLink"
import { cn } from "@/lib/utils"
import { formatRelativeTime } from "@/lib/format"
import { workingChip } from "./attentionGroups"
import { memberName, reportCounts, type CrewCounts, type MemberNeed, type MemberStatus } from "./crew"
import type { ActiveSessionInfo } from "./types"

/** Done members shown before the rest fold into a link. */
const DONE_VISIBLE = 6

const NEED_LABEL: Record<MemberNeed, string> = {
  permission: "permission",
  question: "question",
  input: "input",
  plan: "plan",
  deferred: "deferred",
}

const STATE_ORDER: Record<MemberStatus["state"], number> = { "needs-you": 0, working: 1, done: 2 }

export interface CrewFoldProps {
  host: ActiveSessionInfo
  members: ActiveSessionInfo[]
  counts: CrewCounts
  statusOf: (member: ActiveSessionInfo) => MemberStatus
  open: boolean
  onToggle: () => void
  sessionNames: Record<string, string>
  activeSessionKey: string | null
  onSelectSession: (dirName: string, fileName: string) => void
}

/**
 * The line that closes a crew's root card: how many sessions it started and
 * which of them need someone or are working. Open, it lists them by what they
 * are doing, the finished ones folded after the first few.
 */
export function CrewFold({
  host,
  members,
  counts,
  statusOf,
  open,
  onToggle,
  sessionNames,
  activeSessionKey,
  onSelectSession,
}: CrewFoldProps) {
  const [showAllDone, setShowAllDone] = useState(false)
  const fold = open ? foldOrder(host, members, statusOf) : null
  const summary = `Crew of ${counts.size}${counts.needsYou ? `, ${counts.needsYou} need you` : ""}${counts.working ? `, ${counts.working} working` : ""}`

  return (
    <div data-crew-fold className="mx-2 mb-1">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-label={open ? `Hide crew: ${summary}` : `Show crew: ${summary}`}
        title={summary}
        className="flex min-h-7 w-full items-center gap-1.5 rounded-md px-1.5 text-left text-xs text-muted-foreground outline-none hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <GitFork className="size-3.5" aria-hidden="true" />
        <span className="font-medium">Crew</span>
        <span className="tabular-nums">{counts.size}</span>
        <span className="flex-1" />
        {counts.needsYou > 0 && <span title={`${counts.needsYou} need you`} className="inline-flex items-center gap-1 tabular-nums"><CrewStateIcon state="needs-you" />{counts.needsYou}</span>}
        {counts.working > 0 && <span title={`${counts.working} working`} className="inline-flex items-center gap-1 tabular-nums"><CrewStateIcon state="working" />{counts.working}</span>}
        <ChevronRight className={cn("size-3 shrink-0 motion-safe:transition-transform", open && "rotate-90")} aria-hidden="true" />
      </button>
      {fold && (
        <FoldList
          fold={fold}
          host={host}
          showAllDone={showAllDone}
          onShowAllDone={() => setShowAllDone(true)}
          sessionNames={sessionNames}
          activeSessionKey={activeSessionKey}
          onSelectSession={onSelectSession}
        />
      )}
    </div>
  )
}

function FoldList({
  fold: { byId, statusById, reports, ordered, done },
  host,
  showAllDone,
  onShowAllDone,
  sessionNames,
  activeSessionKey,
  onSelectSession,
}: {
  fold: ReturnType<typeof foldOrder>
  host: ActiveSessionInfo
  showAllDone: boolean
  onShowAllDone: () => void
  sessionNames: Record<string, string>
  activeSessionKey: string | null
  onSelectSession: (dirName: string, fileName: string) => void
}) {
  const isDirect = (value: ActiveSessionInfo) => !value.crew || value.crew.parentId === host.sessionId || !byId.has(value.crew.parentId)
  const shown = showAllDone || done <= DONE_VISIBLE ? ordered : ordered.slice(0, ordered.length - (done - DONE_VISIBLE))
  const hiddenDone = ordered.length - shown.length
  return (
    <ul className="ml-3 flex flex-col gap-px border-l border-sidebar-foreground/15 pl-1.5">
      {shown.map((value) => {
        const status = statusById.get(value.sessionId)!
        const reportCount = reports.get(value.sessionId) ?? 0
        const parent = value.crew ? byId.get(value.crew.parentId) : undefined
        const isActive = activeSessionKey === `${value.dirName}/${value.fileName}`
        const name = memberName(value, { customName: sessionNames[value.sessionId], parent: parent ?? host })
        const activity = memberActivity(value, status)
        const via = !isDirect(value) && parent
          ? ` · via ${memberName(parent, { customName: sessionNames[parent.sessionId], parent: byId.get(parent.crew?.parentId ?? "") ?? host })}`
          : ""
        const reportsLabel = via || (reportCount > 0 ? ` · ${reportCount} ${reportCount === 1 ? "session" : "sessions"}` : "")
        return (
          <li key={value.sessionId} className="flex items-center gap-0.5">
            <button
              type="button"
              data-crew-member={value.sessionId}
              aria-current={isActive ? "true" : undefined}
              aria-label={`${name}${reportsLabel}, ${status.state === "done" ? "finished, " : ""}${activity}`}
              onClick={() => onSelectSession(value.dirName, value.fileName)}
              className={cn(
                "grid min-w-0 flex-1 grid-cols-[14px_minmax(0,1fr)_auto] items-start gap-x-1.5 gap-y-0.5 rounded-md px-1.5 py-1 text-left text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                isActive && "bg-accent",
              )}
            >
              <CrewStateIcon state={status.state} className="mt-px" />
              <span className="min-w-0 line-clamp-2" title={name}>
                {name}
                {reportsLabel && <span className="text-muted-foreground/70">{reportsLabel}</span>}
              </span>
              <span className={cn("text-[11px] tabular-nums", status.state === "done" ? "col-start-3" : "col-span-2 col-start-2", status.state === "needs-you" ? "text-warning" : "text-muted-foreground/80")}>
                {activity}
              </span>
            </button>
            <MemberStatusButton sessionId={value.sessionId} name={name} />
          </li>
        )
      })}
      {hiddenDone > 0 && (
        <li>
          <button
            type="button"
            onClick={onShowAllDone}
            className="rounded-sm px-1.5 py-1 text-[11px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            Show {hiddenDone} more done
          </button>
        </li>
      )}
    </ul>
  )
}

/**
 * The members the fold lists, in one pass over the crew: two levels, the
 * sessions the host started and any deeper one waiting on someone so it
 * never hides behind the session that started it; those needing someone
 * first, then working, then done, each in the order the crew arrives in
 * (newest activity first). Done members come last, so the ones folded away
 * are the tail.
 */
function foldOrder(host: ActiveSessionInfo, members: readonly ActiveSessionInfo[], statusOf: (member: ActiveSessionInfo) => MemberStatus) {
  const byId = new Map([host, ...members].map((value) => [value.sessionId, value]))
  const statusById = new Map(members.map((value) => [value.sessionId, statusOf(value)]))
  const listed = members.filter((value) => (
    !value.crew || value.crew.parentId === host.sessionId || !byId.has(value.crew.parentId)
    || statusById.get(value.sessionId)!.state === "needs-you"
  ))
  const stateOf = (value: ActiveSessionInfo) => statusById.get(value.sessionId)!.state
  const ordered = [...listed].sort((a, b) => STATE_ORDER[stateOf(a)] - STATE_ORDER[stateOf(b)])
  const done = ordered.reduce((count, value) => count + Number(stateOf(value) === "done"), 0)
  return { byId, statusById, reports: reportCounts(members), ordered, done }
}

/** What a member's row says it is doing, with how long ago where that matters. */
function memberActivity(value: ActiveSessionInfo, { state, need }: MemberStatus): string {
  const since = formatRelativeTime(value.lastActivityAt || value.lastModified)
  if (state === "needs-you") return `${NEED_LABEL[need ?? "input"]} · ${since}`
  if (state === "working") return workingChip(value)
  const pullRequest = value.pullRequests?.at(-1)
  return pullRequest ? `#${pullRequest.number} · ${since}` : since
}
