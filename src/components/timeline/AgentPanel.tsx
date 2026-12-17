import { useState, memo, useMemo } from "react"
import { Users, ChevronRight, Loader2, ExternalLink } from "lucide-react"
import { cn } from "@/lib/utils"
import { formatDuration, shortenModel } from "@/lib/format"
import type { SubAgentMessage, ToolCall } from "../../../shared/session/types"
import { AgentActivityPreview } from "./AgentActivityPreview"
import type { SessionAddress } from "@/lib/sessionLoader"
import { LiveSubagentTranscript } from "./LiveSubagentTranscript"
import { agentParentId, canOpenAgent, buildAgentLabelMap, buildParentToolByAgent, orderAgentsByParent, workingAgents } from "./agent-utils"
import { useSubagentContent } from "@/hooks/useSubagentContent"
import { useSessionContext } from "@/contexts/SessionContext"
import { MessageMarkdown, preprocessMediaPaths } from "./markdown-components"
import { Button } from "@/components/ui/button"
import { WORKING_STATUSES } from "../../../shared/sessionActivity"
import { capabilitiesForDirName } from "@/lib/agents"

interface AgentPanelProps {
  messages: SubAgentMessage[]
  turnCalls?: ToolCall[]
  expandAll: boolean
  /** What one of these agents is called at the start of a line: "Sub-agent", "Background agent". */
  noun: string
  /** Calls whose own row streams their agent's live output, so the panel leaves it out. */
  liveOnCallRow?: ReadonlySet<string>
}

/** How an agent that stopped without completing ended, by the status its transcript recorded. */
const UNFINISHED_ENDINGS: ReadonlyMap<string, "Failed" | "Interrupted" | "Cancelled"> = new Map([
  ["failed", "Failed"],
  ["error", "Failed"],
  ["errored", "Failed"],
  ["interrupted", "Interrupted"],
  ["cancelled", "Cancelled"],
  ["canceled", "Cancelled"],
])

function toolCallCount(count: number): string {
  return `${count} tool ${count === 1 ? "call" : "calls"}`
}

/**
 * One line for the sub-agents or background agents a turn ran: who they were
 * and what they cost, in the grammar of a tool call's line.
 *
 * The task and returned text come from the parent. Fetch recent activity
 * only when requested, and keep the full transcript a click away.
 */
export const AgentPanel = memo(function AgentPanel({
  messages,
  turnCalls,
  expandAll,
  noun,
  liveOnCallRow,
}: AgentPanelProps): React.ReactElement | null {
  const [open, setOpen] = useState(false)
  const isOpen = expandAll || open

  const { session, sessionSource, actions, isLive, runtimeRunning, sseState } = useSessionContext()
  const latestTurn = session?.turns.at(-1)
  const observing = sseState === "connected" && (runtimeRunning || (isLive && WORKING_STATUSES.has(session?.digest?.status.status ?? "")))
  const working = useMemo(() => workingAgents(observing ? latestTurn?.subAgentActivity ?? [] : []), [observing, latestTurn])
  const hasSubagentTranscripts = capabilitiesForDirName(sessionSource?.dirName).subagentTranscripts
  const parentSessionId = agentParentId(sessionSource)
  const { enrichedMessages: displayMessages, isLoading, unavailable } =
    useSubagentContent(messages, isOpen && hasSubagentTranscripts, parentSessionId)

  const allMessages = useMemo(() => [...messages, ...displayMessages], [messages, displayMessages])
  const orderedAgents = useMemo(() => orderAgentsByParent(allMessages), [allMessages])
  const agentIds = useMemo(() => orderedAgents.map((agent) => agent.agentId), [orderedAgents])
  const agentLabelMap = useMemo(() => buildAgentLabelMap(displayMessages), [displayMessages])

  // Per-agent stats — merge anything present on the launch event summary or on
  // individual progress messages. The original `messages` array (not enriched)
  // always carries these on the summary/launch event.
  const statsByAgent = useMemo(() => {
    const map = new Map<string, { durationMs?: number; toolUseCount?: number; status?: string }>()
    for (const m of allMessages) {
      const existing = map.get(m.agentId) ?? {}
      if (m.durationMs != null) existing.durationMs = m.durationMs
      if (m.toolUseCount != null) existing.toolUseCount = m.toolUseCount
      if (m.status) existing.status = m.status
      map.set(m.agentId, existing)
    }
    return map
  }, [allMessages])

  // The model an agent ran on, and the effort its Agent call asked for.
  const runByAgent = useMemo(() => {
    const map = new Map<string, { model?: string; effort?: string }>()
    for (const m of allMessages) {
      const existing = map.get(m.agentId) ?? {}
      if (m.model) existing.model = m.model
      if (m.effort) existing.effort = m.effort
      map.set(m.agentId, existing)
    }
    return map
  }, [allMessages])

  const parentToolByAgent = useMemo(() => buildParentToolByAgent(allMessages), [allMessages])
  const liveToolUseId = (agentId: string) => {
    const toolUseId = parentToolByAgent.get(agentId)
    return toolUseId && !liveOnCallRow?.has(toolUseId) ? toolUseId : undefined
  }

  // Pick the "return" message for each agent — the last message that carried
  // non-empty text (what the sub-agent handed back to its parent). Falls back
  // to the latest message seen if none yet carry text (agent still running).
  const finalMessageByAgent = useMemo(() => {
    const withText = new Map<string, SubAgentMessage>()
    const fallback = new Map<string, SubAgentMessage>()
    for (const m of displayMessages) {
      fallback.set(m.agentId, m)
      if (m.text.length > 0) withText.set(m.agentId, m)
    }
    const result = new Map<string, SubAgentMessage>()
    for (const id of agentIds) {
      const pick = withText.get(id) ?? fallback.get(id)
      if (pick) result.set(id, pick)
    }
    return result
  }, [displayMessages, agentIds])

  // Aggregate summary stats for the collapsed header
  const summaryStats = useMemo(() => {
    let totalDuration = 0
    let totalToolUses = 0
    let hasSummary = false
    let unfinished = false
    for (const m of messages) {
      if (m.durationMs != null) { totalDuration += m.durationMs; hasSummary = true }
      if (m.toolUseCount != null) totalToolUses += m.toolUseCount
      if (m.status && UNFINISHED_ENDINGS.has(m.status)) unfinished = true
    }
    if (!hasSummary) return null
    return { totalDuration, totalToolUses, unfinished }
  }, [messages])
  const agentNames = agentIds.map((id) => agentLabelMap.get(id)).filter(Boolean).join(", ")

  const runningCount = agentIds.filter(id => working.has(id)).length
  if (messages.length === 0) return null

  return (
    <div className="min-w-0 rounded-lg border border-border/70 bg-muted/20">
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setOpen(!open)}
        className="group/tool flex min-h-8 pointer-fine:min-h-7 w-full min-w-0 items-center gap-2 rounded-md px-2 py-0.5 text-left text-[13px] leading-5 transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className={cn("flex size-4 shrink-0 items-center justify-center text-muted-foreground", summaryStats?.unfinished && "text-destructive")}>
          {runningCount > 0
            ? <Loader2 className="size-3.5 text-info motion-safe:animate-spin" aria-hidden="true" />
            : <Users className="size-3.5" aria-hidden="true" />}
        </span>
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
          <span className="shrink-0 font-medium text-foreground/90">
            {agentIds.length === 1 ? noun : `${agentIds.length} ${noun.toLowerCase()}s`}
          </span>
          <span className="min-w-0 truncate text-muted-foreground" title={agentNames}>{agentNames}</span>
        </span>
        {runningCount > 0 && <span className="shrink-0 text-xs font-medium text-info">{agentIds.length === 1 ? "Working" : `${runningCount} working`}</span>}
        {summaryStats && (
          <span className="min-w-0 truncate text-xs tabular-nums text-muted-foreground">
            {summaryStats.unfinished && <span className="text-destructive">Did not finish · </span>}
            {formatDuration(summaryStats.totalDuration)}
            {summaryStats.totalToolUses > 0 && ` · ${toolCallCount(summaryStats.totalToolUses)}`}
          </span>
        )}
        <span className="shrink-0 text-xs text-info">{isOpen ? "Hide" : "Details"}</span>
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform",
            isOpen && "rotate-90",
          )}
          aria-hidden="true"
        />
      </button>

      {/* Live transcript is visible even while the panel is collapsed —
          running agents stream here before any return text exists. */}
      {!isOpen && agentIds.map((id) => {
        const toolUseId = liveToolUseId(id)
        return toolUseId ? <LiveSubagentTranscript key={id} toolUseId={toolUseId} /> : null
      })}

      {isOpen && (
        <div className="motion-enter mb-1 ml-[15px] mr-2 mt-1 flex flex-col gap-3">
          {unavailable ? (
            <div className="py-1 text-xs italic text-muted-foreground">
              Sub-agent transcripts aren't available in a shared session.
            </div>
          ) : isLoading && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground py-1">
              <Loader2 className="size-3 animate-spin" />
              Loading agent output...
            </div>
          )}
          {orderedAgents.map(({ agentId: id, depth }) => {
            const msg = finalMessageByAgent.get(id)
            const stats = statsByAgent.get(id)
            const toolId = parentToolByAgent.get(id)
            const tier = toolId && turnCalls?.find(call => call.id === toolId)?.input.service_tier
            const address = hasSubagentTranscripts && sessionSource && parentSessionId && canOpenAgent(id)
              ? { dirName: sessionSource.dirName, fileName: parentSessionId + "/subagents/agent-" + id + ".jsonl" }
              : undefined
            return (
              <AgentReturnItem
                key={id}
                agentLabel={agentLabelMap.get(id) ?? id}
                message={msg}
                stats={stats}
                isRunning={working.has(id)}
                run={runByAgent.get(id)}
                depth={depth}
                liveToolUseId={liveToolUseId(id)}
                address={address}
                requestedTier={typeof tier === "string" ? tier : undefined}
                onOpen={() => { if (address) actions.handleLoadSession(address.dirName, address.fileName) }}
              />
            )
          })}
        </div>
      )}
    </div>
  )
})

// ── Per-agent return block ──────────────────────────────────────────────────

interface AgentReturnItemProps {
  agentLabel: string
  isRunning: boolean
  message: SubAgentMessage | undefined
  stats: { durationMs?: number; toolUseCount?: number; status?: string } | undefined
  run: { model?: string; effort?: string } | undefined
  /** How many agents deep it was launched: 0 for one the main thread started. */
  depth: number
  /** The call whose live output this item streams, unless that call's own row does. */
  liveToolUseId: string | undefined
  address?: SessionAddress
  requestedTier?: string
  onOpen: () => void
}

function AgentReturnItem({
  agentLabel,
  isRunning,
  message,
  stats,
  run,
  depth,
  liveToolUseId,
  address,
  requestedTier,
  onOpen,
}: AgentReturnItemProps): React.ReactElement {
  const speed = requestedTier === "priority" || requestedTier === "fast" ? "Fast"
    : requestedTier === "ultrafast" ? "UltraFast" : requestedTier === "default" ? "Standard" : requestedTier
  const runLabel = [run?.model ? shortenModel(run.model) : null, run?.effort ? `${run.effort} effort` : null]
    .filter(Boolean)
    .join(" · ")
  const text = message?.text
  const markdownText = useMemo(() => preprocessMediaPaths((text ?? []).join("\n\n")), [text])
  const hasText = (text?.length ?? 0) > 0
  const status = stats?.status
  const ending = status ? UNFINISHED_ENDINGS.get(status) : undefined

  return (
    <div className={cn("border-l pl-3", depth === 1 && "ml-4", depth >= 2 && "ml-8")}>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {/* Header: agent label + stats + open button */}
        <div className="group/agent flex min-h-6 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span className="wrap-anywhere text-[13px] font-medium text-foreground/90">{agentLabel}</span>
          {status === "completed" && <span>Completed</span>}
          {ending && <span className={ending === "Failed" ? "text-destructive" : "text-warning"}>{ending}</span>}
          {runLabel && <span>{runLabel}</span>}
          {speed && <span>Requested {speed}</span>}
          {stats?.durationMs != null && <span className="tabular-nums">{formatDuration(stats.durationMs)}</span>}
          {stats?.toolUseCount != null && stats.toolUseCount > 0 && (
            <span className="tabular-nums">{toolCallCount(stats.toolUseCount)}</span>
          )}
          {address && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={onOpen}
              className="ml-auto text-info"
              title="Open this sub-agent's full chat session"
            >
              <ExternalLink data-icon="inline-start" />
              Open chat
            </Button>
          )}
        </div>

        {message?.prompt && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer truncate hover:text-foreground">Task · {message.prompt}</summary>
            <p className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap wrap-anywhere">{message.prompt}</p>
          </details>
        )}
        {address && <AgentActivityPreview key={address.dirName + "/" + address.fileName} {...address} running={isRunning} returned={text?.at(-1)} />}

        {/* Final returned text — what the sub-agent handed back to the parent */}
        {hasText ? (
          <div className="text-xs break-words overflow-hidden">
            <MessageMarkdown>
              {markdownText}
            </MessageMarkdown>
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {(isRunning || ending || !address) && <div className="inline-flex items-center gap-1.5 text-xs italic text-muted-foreground">
              {isRunning ? (
                <>
                  <Loader2 className="size-3 motion-safe:animate-spin" aria-hidden="true" />
                  Working — no return yet
                </>
              ) : ending ? (
                <>{ending} before returning anything</>
              ) : (
                <>No return message from this agent</>
              )}
            </div>}
            {liveToolUseId && <LiveSubagentTranscript toolUseId={liveToolUseId} />}
          </div>
        )}
      </div>
    </div>
  )
}
