import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from "react"
import { sessionMessagePreview } from "@/lib/agents/messagePresentation"
import { handleSearchKeyDown } from "@/components/session-search/searchKeyboard"
import { useHoverPrefetch } from "@/components/LiveSessions/useHoverPrefetch"
import { openAgentCheck } from "@/components/AgentCheck/AgentCheckHost"
import { ChevronDown, ChevronLeft, ChevronRight, FolderOpen, Pencil, Search, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Empty, EmptyHeader, EmptyDescription } from "@/components/ui/empty"
import { memberStatus, type CrewPendingInput, type MemberState } from "@/components/LiveSessions/crew"
import { crewSessionTitle } from "@/components/LiveSessions/crew"
import { STATUS_DOT } from "@/components/LiveSessions/statusDot"
import { sessionGroupKey, sessionHeadline } from "@/components/LiveSessions/sessionListView"
import type { ActiveSessionInfo } from "@/components/LiveSessions/types"
import { usePendingHumanInput } from "@/contexts/PendingHumanInputContext"
import { useSessionInventory } from "@/contexts/SessionInventoryContext"
import { useNativeSidebarSnapshot, nativeProjectLookup, nativeSidebarSessions } from "@/lib/agents/nativeNavigation"
import { useAgentCheck } from "@/hooks/useAgentCheck"
import { useListedPermissions } from "@/hooks/useListedPermissions"
import { useProjectNames } from "@/hooks/useProjectNames"
import { useSessionNames } from "@/hooks/useSessionNames"
import { agentKindForDirName, projectDirNameFor } from "@/lib/agents"
import { formatRelativeTime, parseWorktreePath, projectName } from "@/lib/format"
import { revealSessionById } from "@/lib/revealSession"
import { cn } from "@/lib/utils"
import { agentSummary, dismissGetStarted, EXAMPLE_TASKS, getStartedDismissed, showsGetStarted } from "./firstRun"
import { GetStarted } from "./GetStarted"
import { HomeComposer, type HomeGuideControls, type HomeProject, type HomeStart } from "./HomeComposer"
import { HomeRequestPrompt } from "./HomeRequestPrompt"
import { homeQueue, homeRequestId, homeSessionRows, homeSessions, recentHomeProjects, searchHomeSessions, type HomeRequest, type HomeSession } from "./homeView"

const MEMBER_DOT: Record<MemberState, string> = {
  "needs-you": STATUS_DOT.attention,
  working: STATUS_DOT.working,
  done: "bg-muted-foreground/40",
}
const MEMBER_STATE: Record<MemberState, string> = { "needs-you": "needs you", working: "working", done: "done" }
/** How many working or waiting members a collapsed crew names. */
const CREW_CHIPS = 3

export interface MissionHomeProps {
  onOpenSession: (dirName: string, fileName: string) => void
  onPrefetchSession?: (dirName: string, fileName: string) => void
  /** The full list of projects and their history. */
  onBrowseProjects?: () => void
  /** Starting a session from the home; without it the composer stays hidden. */
  start?: HomeStart
  /** The server started on a machine with no earlier Cogpit data: a new install gets the getting-started card. */
  freshInstall?: boolean
}

/**
 * Where the composer offers to start: the project of the session the user
 * worked in last. A session in a worktree suggests the checkout it belongs to,
 * the way the session rows fold worktrees into their project.
 */
function suggestedProject(latest: ActiveSessionInfo, projectNames: Record<string, string>): HomeProject {
  const worktree = latest.cwd ? parseWorktreePath(latest.cwd) : null
  const cwd = worktree?.parentPath ?? latest.cwd
  const dirName = worktree ? projectDirNameFor(agentKindForDirName(latest.dirName), worktree.parentPath) : latest.dirName
  return { dirName, cwd, name: projectNames[dirName] ?? (cwd ? projectName(cwd) : latest.projectShortName) }
}

/** Typing in a field or holding a modifier is never a page shortcut. */
function isShortcutTarget(event: globalThis.KeyboardEvent): boolean {
  const busy = event.target instanceof HTMLElement && event.target.closest("input,textarea,select,[contenteditable],[role=dialog],[role=listbox],[role=menu]")
  return !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.altKey && !busy
}

/**
 * The first screen: where the next piece of work starts; what is blocked on
 * the user, across every session and crew, answerable one request at a time;
 * and the sessions the user started, each with its crew, searchable across
 * all of them. A single scroll surface keeps the composer, requests and
 * history reachable even with a short window or an on-screen keyboard.
 */
export function MissionHome({ onOpenSession, onPrefetchSession, onBrowseProjects, start, freshInstall = false }: MissionHomeProps) {
  const inventory = useSessionInventory()
  const input = usePendingHumanInput()
  const { names, rename } = useSessionNames()
  const { names: projectNames } = useProjectNames()
  const permissionsOf = useListedPermissions()
  const [query, setQuery] = useState("")
  const searchRef = useRef<HTMLInputElement>(null)
  const sidebarData = useNativeSidebarSnapshot()
  const nativeSidebar = sidebarData?.projectsEnabled === false ? null : sidebarData
  const sessions = useMemo(() => sidebarData ? nativeSidebarSessions(inventory.sessions, sidebarData, false, true) : inventory.sessions.filter((session) => !session.archived), [inventory.sessions, sidebarData])
  const byId = useMemo(() => new Map(sessions.map((session) => [session.sessionId, session])), [sessions])
  const pending = useMemo<CrewPendingInput>(() => ({
    awaitingPermission: input.awaitingPermission,
    awaitingQuestion: input.awaitingQuestion,
    awaitingPrompt: new Set([...input.awaitingElicitation, ...input.awaitingDialog]),
    awaitingPlan: input.awaitingPlan,
  }), [input])
  const statusOf = (member: ActiveSessionInfo) => memberStatus(member, inventory.procBySession, pending)
  const canAnswer = (sessionId: string) => {
    const session = byId.get(sessionId)
    return permissionsOf(session?.access).canInteract
  }
  const queue = homeQueue(input, sessions, canAnswer)
  const nameOf = (sessionId: string) => {
    const row = byId.get(sessionId)
    return row && !row.crew ? sessionHeadline(row, names[sessionId]) : crewSessionTitle(sessionId, byId, names)
  }
  const projectFor = useMemo(() => nativeSidebar && nativeProjectLookup(nativeSidebar), [nativeSidebar])
  const projectLabel = (session: ActiveSessionInfo) => projectFor ? projectFor(session)?.label ?? "Chats" : projectNames[session.dirName] ?? sessionGroupKey(session)
  const rows = homeSessionRows(sessions, statusOf)
  const searching = query.trim().length > 0
  const yours = searching
    ? searchHomeSessions(rows, query, (entry) => [
      nameOf(entry.session.sessionId),
      projectLabel(entry.session),
      entry.session.gitBranch,
      entry.session.cwd,
      entry.session.lastUserMessage,
      entry.session.firstUserMessage,
      entry.landed?.title,
      entry.landed && `#${entry.landed.number}`,
      ...entry.crew.map(({ member }) => nameOf(member.sessionId)),
    ])
    : homeSessions(rows)
  const recent = recentHomeProjects(rows, (session) => ({ ...suggestedProject(session, projectNames), ...(nativeSidebar && { name: projectLabel(session) }) }))
  const open = (sessionId: string) => {
    const session = byId.get(sessionId)
    if (session) onOpenSession(session.dirName, session.fileName)
    else void revealSessionById(sessionId)
  }
  // Agents of the sessions listed here; the machine's other agent processes are not the user's work in Cogpit.
  const processSessions = new Set(inventory.processes.map(process => process.sessionId))
  const running = [...byId.values()].filter(session => session.isActive || processSessions.has(session.sessionId)).length
  const [guideDismissed, setGuideDismissed] = useState(getStartedDismissed)
  const listPending = sessions.length === 0 && (inventory.loading || nativeSidebar === undefined)
  const guideShown = Boolean(start) && !listPending
    && showsGetStarted({ freshInstall, sessionCount: Math.max(sessions.length, inventory.sessions.length), dismissed: guideDismissed })

  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const search = searchRef.current
      if (event.key === "/" && isShortcutTarget(event) && search && !search.closest("[inert]")) {
        event.preventDefault()
        search.focus()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  return (
    <div className="@container/home mobile-scroll h-full min-h-0 min-w-0 overflow-y-auto overscroll-contain">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 px-4 pt-5 sm:gap-6 sm:px-7 md:pt-14 lg:px-10">
        <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Mission Control</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {running > 0 && <span className="flex items-center gap-1.5 rounded-full border border-success/25 bg-success/10 px-2.5 py-1 text-success">
              <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
              {running} {running === 1 ? "agent" : "agents"} running
            </span>}
            {!listPending && queue.length === 0 && <span className="text-muted-foreground">Nothing is waiting on you.</span>}
          </div>
        </div>
        {start && (
          <HomeComposer
            recent={recent}
            start={start}
            guide={guideShown ? (controls) => (
              <FirstRunGuide controls={controls} onDismiss={() => { dismissGetStarted(); setGuideDismissed(true) }} />
            ) : undefined}
            examples={guideShown ? EXAMPLE_TASKS : undefined}
          />
        )}
      </div>
      <div className={cn(
        "mx-auto flex w-full max-w-6xl flex-col items-stretch gap-6 px-4 pt-6 pb-8 sm:px-7 sm:pt-8 lg:px-10",
        queue.length > 0 && "@min-[54rem]/home:grid @min-[54rem]/home:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] @min-[54rem]/home:items-start",
      )}>
          {queue.length > 0 && <NeedsYouQueue queue={queue} input={input} byId={byId} nameOf={nameOf} onOpen={open} canAnswer={canAnswer} />}
          <YourSessions
            loading={listPending}
            sessions={yours}
            total={rows.length}
            query={query}
            onQueryChange={setQuery}
            searchRef={searchRef}
            nameOf={nameOf}
            projectLabel={projectLabel}
            onOpen={open}
            onPrefetchSession={onPrefetchSession}
            onRename={rename}
            onBrowseProjects={onBrowseProjects}
          />
      </div>
    </div>
  )
}

/** The getting-started card, with the agent check it ticks from. */
function FirstRunGuide({ controls, onDismiss }: { controls: HomeGuideControls; onDismiss: () => void }) {
  const check = useAgentCheck()
  const agent = agentSummary(check.agents, check.error)
  const { recheck } = check
  // Someone off installing or signing in comes back to a fresh answer.
  useEffect(() => {
    if (agent.ready) return
    window.addEventListener("focus", recheck)
    return () => window.removeEventListener("focus", recheck)
  }, [agent.ready, recheck])
  return (
    <GetStarted
      agent={agent}
      projectName={controls.project?.name ?? null}
      folderButton={controls.folderButton}
      onCheckAgents={openAgentCheck}
      onDismiss={onDismiss}
    />
  )
}

function SectionHeading({ title, count, children }: { title: string; count?: number; children?: React.ReactNode }) {
  return (
    <div className="mb-3 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2">
      <div className="flex flex-1 items-center gap-2">
        <h2 className="text-base font-semibold">{title}</h2>
        {count !== undefined && <span className="rounded-full bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">{count}</span>}
      </div>
      {children}
    </div>
  )
}

/** "w3-rooftop · Wave 3 coordinator": a member is named with the crew it belongs to. */
function lineageLabel(session: ActiveSessionInfo | undefined, nameOf: (sessionId: string) => string | undefined): string | null {
  const crew = session?.crew
  if (!crew) return null
  return nameOf(crew.rootId) ?? crew.rootTitle ?? null
}

const KIND_LABEL: Record<HomeRequest["kind"], string> = {
  permission: "asked a permission",
  question: "asked a question",
  elicitation: "asked for input",
  dialog: "needs a choice",
  plan: "has a plan to review",
  deferred: "has a deferred permission",
}

function NeedsYouQueue({
  queue,
  input,
  byId,
  nameOf,
  onOpen,
  canAnswer,
}: {
  queue: HomeRequest[]
  input: ReturnType<typeof usePendingHumanInput>
  byId: ReadonlyMap<string, ActiveSessionInfo>
  nameOf: (sessionId: string) => string | undefined
  onOpen: (sessionId: string) => void
  canAnswer: (sessionId: string) => boolean
}) {
  const [index, setIndex] = useState(0)
  const answering = useRef(new Set<string>())
  const at = Math.min(index, queue.length - 1)
  const request = queue[at]!
  const session = byId.get(request.sessionId)
  const lineage = lineageLabel(session, nameOf)
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement
    if (target.closest("input,textarea,select,[contenteditable=true]") || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key === "j" || event.key === "n" || event.key === "ArrowDown") { event.preventDefault(); setIndex(Math.min(queue.length - 1, at + 1)) }
    if (event.key === "k" || event.key === "ArrowUp") { event.preventDefault(); setIndex(Math.max(0, at - 1)) }
    if (event.key === "o") { event.preventDefault(); onOpen(request.sessionId) }
    if ((event.key === "Enter" || event.key === "d") && target === event.currentTarget && canAnswer(request.sessionId)) {
      if (request.kind !== "permission") return
      const decision = event.key === "d" || request.request.defaultToNo ? "deny" : "allow"
      const requestId = request.request.requestId
      if (request.request.availableDecisions && !request.request.availableDecisions.includes(decision)) return
      event.preventDefault()
      if (answering.current.has(requestId) || input.responding.has(requestId)) return
      answering.current.add(requestId)
      void input.respond(request.sessionId, requestId, decision).finally(() => answering.current.delete(requestId))
    }
  }

  return (
    <section aria-label="Needs you" tabIndex={0} onKeyDown={onKeyDown} className="min-w-0 rounded-xl border bg-card p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <SectionHeading title="Needs you" count={queue.length}>
        {queue.length > 1 && (
          <span className="flex items-center gap-1 text-xs tabular-nums text-muted-foreground">
            {at + 1} of {queue.length}
            <Button variant="ghost" size="icon-xs" aria-label="Previous request" disabled={at === 0} onClick={() => setIndex(at - 1)}>
              <ChevronLeft data-icon="inline-start" />
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label="Next request" disabled={at === queue.length - 1} onClick={() => setIndex(at + 1)}>
              <ChevronRight data-icon="inline-start" />
            </Button>
          </span>
        )}
      </SectionHeading>
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-2 px-0.5 text-[13px]">
          <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
          <button type="button" onClick={() => onOpen(request.sessionId)} className="min-w-0 truncate rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            {nameOf(request.sessionId) ?? "A session"}
          </button>
          {lineage && <span className="min-w-0 truncate text-muted-foreground">· {lineage}</span>}
          <span className="ml-auto shrink-0 text-xs tabular-nums text-warning">
            waiting {formatRelativeTime(new Date(request.since).toISOString())}
          </span>
        </div>
        <p className="px-0.5 text-xs text-muted-foreground">{KIND_LABEL[request.kind]}</p>
        <HomeRequestPrompt key={homeRequestId(request)} request={request} input={input} canAnswer={canAnswer(request.sessionId)} onOpen={() => onOpen(request.sessionId)} />
      </div>
      {queue.length > 1 && (
        <ol className="mt-3 flex flex-col" aria-label="Also waiting">
          {queue.map((other, position) => position === at ? null : (
            <li key={homeRequestId(other)}>
              <button
                type="button"
                onClick={() => setIndex(position)}
                className="grid w-full grid-cols-[18px_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[12.5px] outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="text-right text-[11px] tabular-nums text-muted-foreground/80">{position + 1}</span>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">
                    {nameOf(other.sessionId) ?? "A session"}
                    {lineageLabel(byId.get(other.sessionId), nameOf) && (
                      <span className="font-normal text-muted-foreground"> · {lineageLabel(byId.get(other.sessionId), nameOf)}</span>
                    )}
                  </span>
                  <span className="truncate text-[11.5px] text-muted-foreground">{KIND_LABEL[other.kind]}</span>
                </span>
                <span className="text-[11px] tabular-nums text-warning">{formatRelativeTime(new Date(other.since).toISOString())}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      <p className="mt-2 px-0.5 text-[11px] text-muted-foreground/80">J / K move · Enter answers · D denies · O opens</p>
    </section>
  )
}

/** The row's dot: attention if the session or anyone in its crew needs the user, live if any of them is working. */
function rowDot(entry: HomeSession): string | null {
  if (entry.state === "needs-you" || (entry.counts?.needsYou ?? 0) > 0) return STATUS_DOT.attention
  if (entry.state === "working" || (entry.counts?.working ?? 0) > 0) return STATUS_DOT.working
  return null
}

function YourSessions({
  loading,
  sessions,
  total,
  query,
  onQueryChange,
  searchRef,
  nameOf,
  projectLabel,
  onOpen,
  onPrefetchSession,
  onRename,
  onBrowseProjects,
}: {
  loading: boolean
  sessions: HomeSession[]
  total: number
  query: string
  onQueryChange: (query: string) => void
  searchRef: RefObject<HTMLInputElement | null>
  nameOf: (sessionId: string) => string | undefined
  projectLabel: (session: ActiveSessionInfo) => string
  onOpen: (sessionId: string) => void
  onPrefetchSession?: MissionHomeProps["onPrefetchSession"]
  onRename: (sessionId: string, name: string) => void
  onBrowseProjects?: () => void
}) {
  const searching = query.trim().length > 0
  const clear = () => {
    onQueryChange("")
    searchRef.current?.focus()
  }
  return (
    <section aria-label="Your sessions" aria-busy={loading} onKeyDown={searching ? handleSearchKeyDown : undefined} className="flex min-w-0 flex-col">
      <SectionHeading title="Your sessions" count={loading ? undefined : searching ? sessions.length : total}>
        <div className="relative order-last w-full sm:order-none sm:w-56">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            ref={searchRef}
            type="search"
            aria-label="Search sessions"
            placeholder="Search sessions"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); clear(); searchRef.current?.blur() } }}
            className="h-9 pl-8 pr-8 text-base sm:text-sm [&::-webkit-search-cancel-button]:hidden"
          />
          {searching ? (
            <button type="button" aria-label="Clear search" onClick={clear} className="absolute right-1 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              <X className="size-3" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border bg-muted px-1.5 font-mono text-[11px] text-muted-foreground sm:inline" aria-hidden="true">/</kbd>
          )}
        </div>
        {onBrowseProjects && (
          <Button variant="outline" size="sm" onClick={onBrowseProjects}>
            <FolderOpen data-icon="inline-start" />
            All projects
          </Button>
        )}
      </SectionHeading>
      {loading ? <p role="status" className="rounded-xl border px-3 py-5 text-sm text-muted-foreground">Loading chats…</p> : sessions.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyDescription>
              {searching ? `No session matches “${query.trim()}”.` : "Start a session and it shows up here, with every session it starts."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="flex flex-col rounded-xl border bg-card p-1">
          {sessions.map((entry) => (
            <SessionRow key={entry.session.sessionId} entry={entry} nameOf={nameOf} projectLabel={projectLabel} onOpen={onOpen} onPrefetchSession={onPrefetchSession} onRename={onRename} />
          ))}
        </ul>
      )}
    </section>
  )
}

/** One session with its crew; the title can be edited in place, saved with Enter and dropped with Escape. */
function SessionRow({
  entry,
  nameOf,
  projectLabel,
  onOpen,
  onPrefetchSession,
  onRename,
}: {
  entry: HomeSession
  nameOf: (sessionId: string) => string | undefined
  projectLabel: (session: ActiveSessionInfo) => string
  onOpen: (sessionId: string) => void
  onPrefetchSession?: MissionHomeProps["onPrefetchSession"]
  onRename: (sessionId: string, name: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const { session } = entry
  const { onHoverStart, onHoverEnd } = useHoverPrefetch(onPrefetchSession && (() => onPrefetchSession(session.dirName, session.fileName)))
  const title = nameOf(session.sessionId) ?? "Untitled session"
  const ownTitle = sessionHeadline(session)
  const dot = rowDot(entry)
  const preview = sessionMessagePreview(session.lastUserMessage, nameOf)
  const showPreview = preview && preview !== title && !(/(…|\.\.\.)$/.test(title) && preview.startsWith(title.replace(/(…|\.\.\.)$/, "")))
  const commit = () => {
    if (draft === null) return
    const next = draft.trim()
    setDraft(null)
    if (next === title) return
    onRename(session.sessionId, next === ownTitle ? "" : next)
  }
  const details = (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <span className="max-w-full truncate">{projectLabel(session)}</span>
        {entry.counts ? (
          <>
            {entry.counts.working > 0 && <span><span className="font-medium text-foreground tabular-nums">{entry.counts.working}</span> working</span>}
            {entry.counts.needsYou > 0 && <span className="text-warning"><span className="font-medium tabular-nums">{entry.counts.needsYou}</span> need you</span>}
            <span><span className="font-medium text-foreground tabular-nums">{entry.counts.size}</span> in crew</span>
          </>
        ) : (
          entry.state === "working" ? <span className="font-medium text-success">Working</span>
            : entry.state === "needs-you" ? <span className="font-medium text-warning">Needs you</span> : null
        )}
      </span>
      {(entry.landed || showPreview) && <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        {entry.landed && (
          <Badge variant="outline" className="shrink-0">#{entry.landed.number}</Badge>
        )}
        <span className="truncate">
          {entry.landed ? `${entry.landed.title ?? "Pull request"} · ${nameOf(entry.landed.by.sessionId) ?? ""}` : preview}
        </span>
      </span>}
    </span>
  )
  const time = <span className="col-start-2 row-start-1 self-start text-[11px] tabular-nums text-muted-foreground">
    {entry.counts && <span className="sr-only">Crew active </span>}{formatRelativeTime(entry.activityAt)}
  </span>
  const rowClass = "grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-lg py-3 pr-10 pl-3 text-left"

  return (
    <li className="group/row relative border-t border-border/70 first:border-t-0">
      {draft === null ? (
        <button
          type="button"
          data-session-search-item
          onClick={() => onOpen(session.sessionId)}
          onMouseEnter={onHoverStart}
          onMouseLeave={onHoverEnd}
          onFocus={onHoverStart}
          onBlur={onHoverEnd}
          className={cn(rowClass, "outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring")}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {dot && <span className={cn("size-1.5 shrink-0 rounded-full", dot)} aria-hidden="true" />}
            <span className="truncate text-sm font-medium" title={title}>{title}</span>
          </span>
          {time}
          {details}
        </button>
      ) : (
        <div className={rowClass}>
          <span className="flex min-w-0 items-center gap-2.5">
            {dot && <span className={cn("size-1.5 shrink-0 rounded-full", dot)} aria-hidden="true" />}
            <Input
              autoFocus
              aria-label="Session name"
              value={draft}
              placeholder={ownTitle}
              onChange={(event) => setDraft(event.target.value)}
              onFocus={(event) => event.target.select()}
              onBlur={commit}
              onKeyDown={(event) => {
                if (event.key === "Enter") { event.preventDefault(); commit() }
                if (event.key === "Escape") { event.preventDefault(); setDraft(null) }
              }}
              className="h-7 max-w-md text-[13.5px] font-medium"
            />
          </span>
          {time}
          {details}
        </div>
      )}
      {entry.crew.length > 0 && <CrewStrip entry={entry} title={title} nameOf={nameOf} onOpen={onOpen} />}
      {draft === null && (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Rename ${title}`}
          title="Rename"
          onClick={() => setDraft(title)}
          className="absolute top-2.5 right-2 text-muted-foreground transition-opacity sm:opacity-0 sm:group-hover/row:opacity-100 focus-visible:opacity-100"
        >
          <Pencil data-icon="icon" />
        </Button>
      )}
    </li>
  )
}

/**
 * A session's crew under its row: the members working or waiting on the user
 * by name, and the whole crew, however large, one click away.
 */
function CrewStrip({
  entry,
  title,
  nameOf,
  onOpen,
}: {
  entry: HomeSession
  title: string
  nameOf: (sessionId: string) => string | undefined
  onOpen: (sessionId: string) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const live = entry.crew.filter(({ state }) => state !== "done")
  const named = live.slice(0, CREW_CHIPS)
  const viaOf = (member: ActiveSessionInfo) => {
    const parentId = member.crew?.parentId
    return parentId && parentId !== entry.session.sessionId ? nameOf(parentId) : undefined
  }
  return (
    <div className="-mt-1.5 flex flex-col gap-1.5 px-3 pb-3">
      <div role="group" aria-label={`${title} crew`} className="flex min-w-0 flex-wrap items-center gap-1.5">
        {!expanded && named.map(({ member, state }) => (
          <button
            key={member.sessionId}
            type="button"
            aria-label={`Open ${nameOf(member.sessionId) ?? "crew member"}`}
            onClick={() => onOpen(member.sessionId)}
            className="flex max-w-56 items-center gap-1.5 rounded-md border border-border/70 px-2 py-0.5 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className={cn("size-1.5 shrink-0 rounded-full", MEMBER_DOT[state])} aria-hidden="true" />
            <span className="truncate">{nameOf(member.sessionId) ?? "Crew member"}</span>
          </button>
        ))}
        {!expanded && live.length > named.length && (
          <span className="text-xs tabular-nums text-muted-foreground">+{live.length - named.length} more</span>
        )}
        <Button
          variant="ghost"
          size="xs"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="text-muted-foreground"
        >
          <ChevronDown data-icon="inline-start" className={cn("transition-transform", expanded && "rotate-180")} />
          {expanded ? "Hide crew" : `Show crew (${entry.crew.length})`}
        </Button>
      </div>
      {expanded && (
        <ul aria-label={`${title} crew members`} className="flex max-h-72 flex-col overflow-y-auto rounded-md border border-border/70">
          {entry.crew.map(({ member, state }) => (
            <li key={member.sessionId}>
              <button
                type="button"
                aria-label={`Open ${nameOf(member.sessionId) ?? "crew member"}`}
                onClick={() => onOpen(member.sessionId)}
                className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 px-2.5 py-1.5 text-left text-xs outline-none hover:bg-accent focus-visible:bg-accent"
              >
                <span className={cn("size-1.5 rounded-full", MEMBER_DOT[state])} aria-hidden="true" />
                <span className="truncate">
                  {nameOf(member.sessionId) ?? "Crew member"}
                  {viaOf(member) && <span className="text-muted-foreground"> · via {viaOf(member)}</span>}
                </span>
                <span className={cn("tabular-nums text-muted-foreground", state === "needs-you" && "text-warning")}>
                  {state === "done" ? formatRelativeTime(member.lastActivityAt || member.lastModified) : MEMBER_STATE[state]}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
