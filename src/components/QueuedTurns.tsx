import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react"
import { ArrowUp, Pencil, X } from "lucide-react"
import type { CommandReceipt } from "../../shared/contracts/orchestration"
import type { Turn } from "../../shared/session/types"
import { getUserMessageText } from "../../shared/session/parser"
import { descriptorFor } from "../../shared/session/agent-descriptors"
import { conversationStateFor, EMPTY_CONVERSATION } from "@/lib/conversationState"
import { ThreadMessage } from "@/components/timeline/ThreadMessage"
import { ReaderBubble } from "./timeline/ReaderBubble"
import { UserMessage } from "@/components/timeline/UserMessage"
import { nativePromptFraming } from "@/lib/agents/messagePresentation"
import { useComposerQueue } from "@/lib/composerQueue"
import { NoticeLine } from "@/components/timeline/NoticeLine"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"

const noopSubscribe = () => () => {}
const emptySnapshot = () => EMPTY_CONVERSATION
const NO_TURNS: Turn[] = []
const NOT_STARTED = new Set<CommandReceipt["state"]>(["queued", "held", "dispatching", "delivered"])
const CLOCK_SKEW_MS = 2000

/**
 * Commands that have not yet appeared as turns. A delivered command stays
 * until the transcript shows its turn, which can arrive before the queue's
 * next poll; a delivered steer joins the running turn instead of starting one.
 * A held command always stays: it blocks the queue until someone resumes it.
 */
export function waitingCommands(commands: CommandReceipt[], turns: Turn[]): CommandReceipt[] {
  const shown = new Set<string>()
  const windowStart = Date.parse(turns[0]?.timestamp ?? "")
  return commands
    .filter((command) => NOT_STARTED.has(command.state))
    .sort((a, b) => a.position - b.position)
    .filter((command) => {
      if (command.state === "held") return true
      // An acknowledged message can belong to a page above the loaded window.
      // Its absent echo is history, not a pending card at the live end.
      if (command.state === "delivered" && Math.max(command.updatedAt, command.createdAt) < windowStart - CLOCK_SKEW_MS) return false
      const message = (command.message ?? "").trim()
      const matches = (key: string, text: string, timestamp: string | undefined) => {
        if (shown.has(key) || text.trim() !== message) return false
        const time = Date.parse(timestamp ?? "")
        if (!Number.isFinite(time) || time < command.createdAt - CLOCK_SKEW_MS) return false
        shown.add(key)
        return true
      }
      for (let i = turns.length - 1; i >= 0; i--) {
        const turn = turns[i]!
        for (let b = turn.contentBlocks.length - 1; b >= 0; b--) {
          const block = turn.contentBlocks[b]!
          if (block.kind === "queued_prompt" && matches(`${i}:${b}`, block.content, block.timestamp)) return false
        }
        if (matches(`${i}:prompt`, getUserMessageText(turn.userMessage), turn.timestamp)) return false
        if (Date.parse(turns[i]!.timestamp) < command.createdAt - CLOCK_SKEW_MS) break
      }
      return true
    })
}

/** Keys by text and occurrence, so a message keeps its element when the optimistic copy hands over to the accepted command. */
function occurrenceKeys(messages: string[]): string[] {
  const seen = new Map<string, number>()
  return messages.map((message) => {
    const n = seen.get(message) ?? 0
    seen.set(message, n + 1)
    return `${message}#${n}`
  })
}

function QueuedMessage({ message, actions, editor, error, label }: { message: string; actions?: ReactNode; editor?: ReactNode; error?: string; label?: string }) {
  const source = nativePromptFraming(message)
  if (!editor && source?.kind === "silent") return null
  if (!editor && source?.kind === "agent" && !actions) return <ThreadMessage {...source} status={label} />
  return (
    <div className="group/queued rounded-lg border border-dashed border-border bg-prompt-surface p-3 transition-colors focus-within:border-ring">
      {label && <div className="mb-1 text-xs text-muted-foreground">{label}</div>}
      {editor ?? (
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            {source?.kind === "system"
              ? <NoticeLine content={`${source.title}\n${source.body}`} level="notice" />
              : <UserMessage content={message} timestamp="" />}
          </div>
          {/* Delayed so a message the agent picks up right away never flashes its controls. */}
          {actions && (
            <div className="motion-enter flex shrink-0 items-center gap-0.5 transition-opacity sm:opacity-0 sm:group-hover/queued:opacity-100 sm:group-focus-within/queued:opacity-100" style={{ animationDelay: "400ms" }}>
              {actions}
            </div>
          )}
        </div>
      )}
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
    </div>
  )
}

function ImmediateMessage({ message, delivered = false }: { message: string; delivered?: boolean }) {
  const source = nativePromptFraming(message)
  if (source?.kind === "silent") return null
  return (
    <div>
      <div className="mb-1 text-right text-xs text-muted-foreground">{delivered ? "Sent" : "Sending…"}</div>
      {source?.kind === "system"
        ? <NoticeLine content={source.title + "\n" + source.body} level="notice" />
        : <ReaderBubble><UserMessage content={message || "Image attachment"} timestamp="" compact /></ReaderBubble>}
    </div>
  )
}

interface QueuedTurnsProps {
  /** Null while a new session is still being created. */
  sessionId: string | null
  turns?: Turn[]
  /** Messages sent from here that the server has not accepted yet. */
  pendingMessages: string[]
  pendingSendIds?: string[]
  canManage: boolean
  isMobile: boolean
}

export function QueuedTurns({ sessionId, turns = NO_TURNS, pendingMessages, pendingSendIds, canManage, isMobile }: QueuedTurnsProps) {
  const queueEnabled = useComposerQueue()
  const [expandedSession, setExpandedSession] = useState<string | null>(null)
  const owner = useMemo(() => sessionId && canManage ? conversationStateFor(sessionId) : null, [sessionId, canManage])
  const state = useSyncExternalStore(owner?.subscribe ?? noopSubscribe, owner?.snapshot ?? emptySnapshot)
  const outstanding = useMemo(() => waitingCommands(state.commands, turns), [state.commands, turns])
  const { relays, direct, waiting } = useMemo(() => {
    const relays: ReactNode[] = []
    const direct: CommandReceipt[] = []
    const waiting: CommandReceipt[] = []
    for (const command of outstanding) {
      const source = nativePromptFraming(command.message ?? "")
      if (source?.kind === "agent" && command.state !== "held") {
        const status = command.state === "delivered" ? "Sent"
          : command.state === "queued" && command.intent === "queue" ? "Waiting for next turn" : "Sending…"
        relays.push(<ThreadMessage key={command.id} {...source} status={status} />)
      } else if (command.state !== "held" && (command.intent !== "queue" || command.delivery === "steered")) {
        direct.push(command)
      } else {
        waiting.push(command)
      }
    }
    return { relays, direct, waiting }
  }, [outstanding])
  const [editing, setEditing] = useState<{ id: string; message: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<{ id: string | null; message: string } | null>(null)

  const receiptIds = useMemo(() => new Set(state.commands.map(command => command.id)), [state.commands])
  const previews = pendingMessages.flatMap((message, index) => {
    const id = pendingSendIds?.[index]
    return id && receiptIds.has(id) ? [] : [{ id, message }]
  })
  const pendingInQueue = queueEnabled ? previews : []
  const immediateMessages: Array<{ id?: string; message: string; delivered?: boolean }> = direct.map(command => ({
    id: command.id,
    message: command.message ?? "",
    delivered: command.state === "delivered",
  }))
  if (!queueEnabled) immediateMessages.push(...previews)
  const immediate = relays.length > 0 || immediateMessages.length > 0
    ? <div className={cn("space-y-2 py-2", !isMobile && "px-4")}>
        {relays}
        {immediateMessages.map(({ id, message, delivered }, index) => <ImmediateMessage key={id ?? index} message={message} delivered={delivered} />)}
      </div>
    : null
  if (!waiting.length && !pendingInQueue.length) return immediate

  const canSteer = state.conversation ? descriptorFor(state.conversation.binding.agent).capabilities.midTurnSteering : false
  const movable = outstanding.filter((command) => command.state === "queued" || command.state === "held").map((command) => command.id)
  const paused = waiting.find((command) => command.state === "held")
  const pauseReason = paused?.error === "Host restarted; resume this queue after reviewing it."
    ? "Cogpit restarted before delivery. Send or remove the saved messages."
    : paused?.error
  const allDelivered = waiting.length > 0 && !pendingInQueue.length && waiting.every(command => command.state === "delivered")
  const keys = occurrenceKeys([...waiting.map((command) => command.message ?? ""), ...pendingInQueue.map(preview => preview.message)])

  async function act(commandId: string | null, body: Record<string, unknown>) {
    if (!owner || !sessionId) return
    setBusy(true); setFailure(null)
    try { await owner.action({ ...body, sessionId }); setEditing(null) }
    catch (error) { setFailure({ id: commandId, message: error instanceof Error ? error.message : "Couldn't update the queue" }) }
    finally { setBusy(false) }
  }

  function moveUp(commandId: string) {
    const ids = [...movable]
    const index = ids.indexOf(commandId)
    if (index < 1) return
    ids.splice(index - 1, 2, ids[index]!, ids[index - 1]!)
    void act(commandId, { action: "reorder", commandIds: ids })
  }

  function saveEdit(commandId: string, message: string) {
    if (!message.trim()) return
    void act(commandId, { action: "edit", commandId, newCommandId: crypto.randomUUID(), message })
  }

  const collapsed = !queueEnabled && sessionId && expandedSession !== sessionId
  if (collapsed) {
    let label = `${waiting.length} queued · Show`
    if (paused) {
      const unsent = waiting.filter(command => command.state === "queued" || command.state === "held").length
      label = `${unsent} unsent ${unsent === 1 ? "message" : "messages"} · Show`
    } else if (allDelivered) label = "Sent"
    else if (waiting.every(command => command.intent === "steer")) label = "Sending…"
    return (
      <>
        {immediate}
        <button type="button" className="mx-4 py-1 text-xs text-muted-foreground hover:text-foreground" aria-expanded={false}
          onClick={() => setExpandedSession(sessionId)}>{label}</button>
      </>
    )
  }
  return (
    <>
      {immediate}
      <section aria-label="Queued messages" className={cn("flex flex-col gap-2 py-5", !isMobile && "px-4")}>
        <div className="flex min-h-6 items-center gap-2 text-xs text-muted-foreground">
          <span className="shrink-0">{paused ? "Queue paused" : allDelivered ? "Sent" : !queueEnabled && waiting.every(command => command.intent === "steer") ? "Sending…" : "Queued"}</span>
          {!queueEnabled && sessionId && expandedSession === sessionId && <Button size="xs" variant="ghost" aria-expanded onClick={() => setExpandedSession(null)}>Hide</Button>}
          {pauseReason && <span className="min-w-0" title={pauseReason}>{pauseReason}</span>}
          {paused && canManage && <Button size="xs" variant="outline" className="ml-auto" disabled={busy} onClick={() => void act(null, { action: "resume" })}>Resume</Button>}
        </div>
        {failure?.id === null && <p className="text-xs text-destructive">{failure.message}</p>}
        {waiting.map((command, i) => {
          const message = command.message ?? ""
          const source = nativePromptFraming(message)
          if (source?.kind === "agent") return <div key={command.id}>
            <ThreadMessage {...source} status="Delivery paused" />
            {canManage && <Button size="xs" variant="ghost" disabled={busy} onClick={() => void act(command.id, { action: "cancel", commandId: command.id })}>Discard unsent message</Button>}
            {failure?.id === command.id && <p className="text-xs text-destructive">{failure.message}</p>}
          </div>
          const draft = editing?.id === command.id ? editing.message : null
          const manageable = canManage && (queueEnabled || command.state === "held") && (command.state === "queued" || command.state === "held")
          return (
            <QueuedMessage
              key={keys[i]}
              message={message}
              {...(command.state === "delivered" && !allDelivered ? { label: "Sent" } : {})}
              error={failure?.id === command.id ? failure.message : undefined}
              actions={manageable && draft === null && <>
                {movable.indexOf(command.id) > 0 && (
                  <Button size="icon-xs" variant="ghost" aria-label="Move up" title="Move up" disabled={busy} onClick={() => moveUp(command.id)}><ArrowUp /></Button>
                )}
                <Button size="icon-xs" variant="ghost" aria-label="Edit" title="Edit" disabled={busy} onClick={() => setEditing({ id: command.id, message })}><Pencil /></Button>
                <Button size="icon-xs" variant="ghost" aria-label="Remove from queue" title="Remove from queue" disabled={busy} onClick={() => void act(command.id, { action: "cancel", commandId: command.id })}><X /></Button>
                <Button
                  size="xs"
                  variant="ghost"
                  title={canSteer ? "Add this to the current turn" : "Stop the current turn and send this now"}
                  disabled={busy}
                  onClick={() => void act(command.id, { action: canSteer ? "steer" : "restart", commandId: command.id, newCommandId: crypto.randomUUID() })}
                >
                  Send now
                </Button>
              </>}
              editor={draft !== null ? (
                <form onSubmit={(event) => { event.preventDefault(); saveEdit(command.id, draft) }}>
                  <Textarea
                    aria-label="Edit queued message"
                    autoFocus
                    value={draft}
                    className="min-h-0 resize-none rounded-none border-0 bg-transparent p-0 shadow-none focus-visible:ring-0 md:text-sm"
                    onChange={(event) => setEditing({ id: command.id, message: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") setEditing(null)
                      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); saveEdit(command.id, draft) }
                    }}
                  />
                  <div className="mt-2 flex justify-end gap-1">
                    <Button type="button" size="xs" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                    <Button type="submit" size="xs" disabled={busy || !draft.trim()}>Save</Button>
                  </div>
                </form>
              ) : undefined}
            />
          )
        })}
        {pendingInQueue.map(({ message }, i) => <QueuedMessage key={keys[waiting.length + i]} message={message} />)}
      </section>
    </>
  )
}
