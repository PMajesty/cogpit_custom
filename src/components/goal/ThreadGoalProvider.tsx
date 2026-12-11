import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Check, ChevronDown, Flag, LoaderCircle, Pause, Pencil, Play, Trash2, X } from "lucide-react"
import { getActiveDeviceScope, getActiveIdentity } from "@/lib/device"
import { authFetch } from "@/lib/auth"
import { readError } from "@/lib/httpJson"
import type { AgentKind } from "@/lib/agents"
import { threadGoalPath } from "@/lib/agents/goals"
import { agentShortName } from "@/lib/agents/presentation"
import { formatTokenCount } from "@/lib/format"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { GOAL_OBJECTIVE_LIMIT, goalObjectiveLength } from "../../../shared/session/goalObjective"
import { GoalObjectiveTextarea } from "./GoalObjectiveTextarea"
import { GoalContext, type GoalControls } from "./context"
import { GOAL_EDITOR_CLASS, GOAL_PANEL_CLASS } from "./styles"

interface ThreadGoal {
  threadId: string
  objective: string
  status: string
  tokenBudget: number | null
  tokensUsed: number
  timeUsedSeconds: number
}

interface GoalResponse {
  goal: ThreadGoal | null
}

function statusLabel(status: string): string {
  if (status === "usageLimited") return "Usage limited"
  if (status === "budgetLimited") return "Budget limited"
  return status.charAt(0).toUpperCase() + status.slice(1)
}

function statusVariant(status: string): "default" | "secondary" | "destructive" | "outline" {
  if (status === "complete") return "secondary"
  if (status === "blocked" || status.endsWith("Limited")) return "destructive"
  if (status === "paused") return "outline"
  return "default"
}

/** Goal controls for an agent that keeps goals on the CLI, behind a proxied thread API. */
export function ThreadGoalProvider({
  agentKind,
  threadId,
  children,
}: { agentKind: AgentKind; threadId: string; children: ReactNode }) {
  const agentName = agentShortName(agentKind)
  const identity = JSON.stringify([getActiveDeviceScope(), getActiveIdentity(), threadId])
  const recent = useRef(new Map<string, ThreadGoal | null>())
  const [reading, setReading] = useState({ identity, goal: null as ThreadGoal | null })
  const goal = reading.identity === identity ? reading.goal : recent.current.get(identity) ?? null
  const setGoal = useCallback((next: ThreadGoal | null) => {
    recent.current.delete(identity)
    recent.current.set(identity, next)
    if (recent.current.size > 5) recent.current.delete(recent.current.keys().next().value!)
    setReading(previous => previous.identity === identity ? { identity, goal: next } : previous)
  }, [identity])
  const [available, setAvailable] = useState(true)
  const [editing, setEditing] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [objective, setObjective] = useState("")
  const [tokenBudget, setTokenBudget] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [budgetError, setBudgetError] = useState<string | null>(null)
  const fieldId = useId()
  const currentIdentity = useRef(identity)
  const writeVersion = useRef(0)
  const writing = useRef<string | null>(null)
  useLayoutEffect(() => {
    currentIdentity.current = identity
    return () => { currentIdentity.current = "" }
  }, [identity])

  if (reading.identity !== identity) {
    setReading({ identity, goal })
    setExpanded(false)
    setEditing(false)
    setError(null)
    setBudgetError(null)
    setSaving(false)
    setAvailable(true)
  }

  // A refresh failure is not worth surfacing: the goal panel keeps showing the
  // last value it had and the next poll retries. User-initiated writes surface errors.
  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (writing.current === identity) return
    const version = writeVersion.current
    try {
      const res = await authFetch(threadGoalPath(threadId), { signal })
      if (signal?.aborted || version !== writeVersion.current) return
      if ([401, 403, 404, 501].includes(res.status)) {
        setGoal(null)
        setAvailable(false)
        return
      }
      if (!res.ok) return
      const data = await res.json() as GoalResponse
      if (signal?.aborted || version !== writeVersion.current) return
      setGoal(data.goal)
      setAvailable(true)
    } catch {
      // Aborted on unmount, or the server is briefly unreachable.
    }
  }, [threadId, identity, setGoal])

  useEffect(() => {
    const controller = new AbortController()
    void refresh(controller.signal)
    // A 404/501 means this build of the CLI has no goals endpoint, so polling it
    // again never starts working. Stop instead of retrying forever.
    const interval = available ? setInterval(() => void refresh(controller.signal), 10_000) : undefined
    return () => {
      controller.abort()
      if (interval !== undefined) clearInterval(interval)
    }
  }, [refresh, available])

  const beginEditing = useCallback(() => {
    setObjective(goal?.objective ?? "")
    setTokenBudget(goal?.tokenBudget?.toString() ?? "")
    setError(null)
    setBudgetError(null)
    setEditing(true)
  }, [goal])

  const goalTooLong = goalObjectiveLength(objective) > GOAL_OBJECTIVE_LIMIT
  const mutate = async (failureMessage: string, operation: () => Promise<ThreadGoal | null>, closeEditor = false) => {
    if (writing.current === identity) return
    writing.current = identity
    const version = ++writeVersion.current
    const isCurrent = () => currentIdentity.current === identity && writeVersion.current === version
    setSaving(true)
    setError(null)
    try {
      const next = await operation()
      if (isCurrent()) {
        setGoal(next)
        if (closeEditor) setEditing(false)
      }
    } catch (failure) {
      if (isCurrent()) setError(failure instanceof Error ? failure.message : failureMessage)
    } finally {
      if (writeVersion.current === version) {
        writing.current = null
        if (currentIdentity.current === identity) setSaving(false)
      }
    }
  }

  const postGoal = (update: { status: string; objective?: string; tokenBudget?: number | null }, failure: string, closeEditor?: boolean) =>
    mutate(failure, async () => {
      const res = await authFetch(threadGoalPath(threadId), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(update),
      })
      if (!res.ok) throw new Error(await readError(res, failure))
      return (await res.json() as GoalResponse).goal
    }, closeEditor)

  const saveGoal = () => {
    const trimmed = objective.trim()
    if (!trimmed || goalTooLong || saving) return
    const parsedBudget = tokenBudget.trim() ? Number(tokenBudget) : null
    if (parsedBudget !== null && (!/^\d+$/.test(tokenBudget.trim()) || !Number.isSafeInteger(parsedBudget) || parsedBudget <= 0)) {
      setBudgetError("Enter a positive whole number or leave the budget blank.")
      return
    }
    setBudgetError(null)
    return postGoal({
      objective: trimmed,
      status: goal?.status === "complete" ? "active" : goal?.status ?? "active",
      tokenBudget: parsedBudget,
    }, "Could not save goal", true)
  }

  const updateStatus = (status: "active" | "paused" | "complete") =>
    postGoal({ status }, "Could not update goal")

  const clearGoal = () => mutate("Could not clear goal", async () => {
    const res = await authFetch(threadGoalPath(threadId), { method: "DELETE" })
    if (!res.ok) throw new Error(await readError(res, "Could not clear goal"))
    return null
  })

  const percent = goal?.tokenBudget
    ? Math.min(100, (goal.tokensUsed / goal.tokenBudget) * 100)
    : null

  let section: ReactNode = null

  if (available && editing) {
    section = (
      <form
        className={GOAL_EDITOR_CLASS}
        noValidate
        aria-busy={saving}
        onSubmit={(event) => {
          event.preventDefault()
          void saveGoal()
        }}
      >
        <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-foreground">
          <Flag className="size-3.5" data-icon="inline-start" />
          {goal ? "Edit long-running goal" : "Set a long-running goal"}
        </div>
        <FieldGroup className="gap-2">
          <Field>
            <FieldLabel className="sr-only" htmlFor={fieldId + "-objective"}>Goal objective</FieldLabel>
            <GoalObjectiveTextarea
              id={fieldId + "-objective"}
              disabled={saving}
              value={objective}
              onChange={(event) => setObjective(event.target.value)}
              placeholder={`What should ${agentName} keep working toward?`}
            />
          </Field>
          <Field orientation="horizontal" data-invalid={budgetError ? true : undefined}>
            <FieldLabel className="text-xs text-muted-foreground" htmlFor={fieldId + "-budget"}>Token budget</FieldLabel>
            <Input
              id={fieldId + "-budget"}
              inputMode="numeric"
              value={tokenBudget}
              onChange={(event) => { setTokenBudget(event.target.value); setBudgetError(null) }}
              placeholder="Optional"
              className="ml-auto h-8 w-28"
              aria-invalid={Boolean(budgetError)}
              aria-describedby={budgetError ? fieldId + "-budget-error" : undefined}
              disabled={saving}
            />
          </Field>
        </FieldGroup>
        {budgetError && <FieldError id={fieldId + "-budget-error"} role="alert" className="mt-1.5">{budgetError}</FieldError>}
        {error && <FieldError role="alert" className="mt-1.5 wrap-anywhere">{error}</FieldError>}
        <div className="mt-2 flex items-center justify-end gap-1">
          <Button type="button" variant="ghost" size="xs" disabled={saving} onClick={() => setEditing(false)}>
            <X data-icon="inline-start" />
            Cancel
          </Button>
          <Button type="submit" size="xs" disabled={saving || goalTooLong || !objective.trim()}>
            {saving ? <LoaderCircle data-icon="inline-start" className="animate-spin motion-reduce:animate-none" /> : <Check data-icon="inline-start" />}
            {saving ? "Saving…" : "Save goal"}
          </Button>
        </div>
      </form>
    )
  } else if (available && goal) {
    const isPaused = goal.status === "paused"
    const isComplete = goal.status === "complete"
    section = (
      <section className={expanded ? "w-full" : GOAL_PANEL_CLASS} aria-label={`${agentName} goal`}>
        <div className="flex min-w-0 items-center gap-1">
          <button type="button" className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            aria-expanded={expanded} aria-controls={fieldId + "-details"} onClick={() => setExpanded(!expanded)}
            title={expanded ? "Hide goal details" : "Show goal details"}>
            <Flag className="size-4 shrink-0 text-info" aria-hidden />
            <span className="min-w-0 truncate">{expanded ? "Goal details" : goal.objective}</span>
            <ChevronDown className={expanded ? "size-3 shrink-0 rotate-180" : "size-3 shrink-0"} aria-hidden />
          </button>
          {goal.status !== "active" && <Badge variant={statusVariant(goal.status)}>{statusLabel(goal.status)}</Badge>}
          {!isComplete && <Button type="button" variant="ghost" size="icon-xs" title={isPaused ? "Resume goal" : "Pause goal"} disabled={saving}
            aria-label={isPaused ? "Resume goal" : "Pause goal"} onClick={() => void updateStatus(isPaused ? "active" : "paused")}>
            {isPaused ? <Play /> : <Pause />}
          </Button>}
          <Button type="button" variant="ghost" size="icon-xs" onClick={beginEditing} disabled={saving} aria-label="Edit goal" title="Edit goal">
            <Pencil />
          </Button>
        </div>
        {expanded && <div id={fieldId + "-details"} className="mt-1 border-t px-1.5 pt-2 pb-1">
          <p tabIndex={0} aria-label="Full goal" className="max-h-[24dvh] overflow-y-auto overscroll-contain whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed">{goal.objective}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <span className="mr-auto tabular-nums text-muted-foreground">
              {formatTokenCount(goal.tokensUsed)}{goal.tokenBudget ? ` / ${formatTokenCount(goal.tokenBudget)}` : ""} tokens · {Math.max(0, Math.round(goal.timeUsedSeconds / 60))}m
            </span>
            {!isComplete && <Button type="button" variant="ghost" size="xs" onClick={() => void updateStatus("complete")} disabled={saving}>
              <Check />Mark goal complete
            </Button>}
            <Button type="button" variant="ghost" size="xs" onClick={() => void clearGoal()} disabled={saving} className="text-destructive">
              <Trash2 />Clear goal
            </Button>
          </div>
        </div>}
        {error && <FieldError role="alert">{error}</FieldError>}
        {percent !== null && (
          <Progress className="mt-1 mb-0.5" value={percent} aria-label={`${percent.toFixed(0)}% of goal token budget used`} />
        )}
      </section>
    )
  }

  const controls = useMemo<GoalControls>(
    () => ({ section, canCreate: available && !goal && !editing, beginEditing }),
    [section, available, goal, editing, beginEditing],
  )

  return <GoalContext.Provider value={controls}>{children}</GoalContext.Provider>
}
