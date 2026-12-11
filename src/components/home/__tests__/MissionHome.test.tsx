import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { PendingHumanInput } from "@/contexts/PendingHumanInputContext"
import type { ActiveSessionInfo } from "@/components/LiveSessions/types"
import type { ProviderAccount } from "@/lib/agents/providerAccounts"
import { AgentAccountPicker } from "@/components/AgentAccountPicker"
import { instanceDirName } from "../../../../shared/session/instances"

const state = vi.hoisted(() => ({
  nativePending: false, inventoryLoading: false, sessions: [] as ActiveSessionInfo[], input: {} as PendingHumanInput, canInteract: true,
  processes: [] as Array<{ pid: number; sessionId: string | null }>,
  agents: null as unknown[] | null, recheck: vi.fn(),
  accounts: [] as ProviderAccount[],
  fetchProviderUpdates: vi.fn(async () => [] as unknown[]),
}))
vi.mock("@/lib/agents/providerAccounts", async (actual) => ({
  ...await actual<typeof import("@/lib/agents/providerAccounts")>(),
  useProviderAccounts: () => ({ listing: { instances: state.accounts, administer: true } }),
}))
vi.mock("@/lib/providerUpdates", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/providerUpdates")>()),
  fetchProviderUpdates: state.fetchProviderUpdates,
}))
vi.mock("@/lib/agents/nativeNavigation", async (original) => ({
  ...(await original<typeof import("@/lib/agents/nativeNavigation")>()),
  useNativeSidebarSnapshot: () => state.nativePending ? undefined : null,
}))
vi.mock("@/contexts/SessionInventoryContext", () => ({
  useSessionInventory: () => ({ loading: state.inventoryLoading, sessions: state.sessions, procBySession: new Map(), processes: state.processes }),
}))
vi.mock("@/hooks/useAgentCheck", () => ({
  useAgentCheck: () => ({ agents: state.agents, checking: false, error: null, recheck: state.recheck }),
}))
const openAgentCheck = vi.fn()
vi.mock("@/components/AgentCheck/AgentCheckHost", () => ({ openAgentCheck: () => openAgentCheck() }))
vi.mock("@/contexts/PendingHumanInputContext", () => ({ usePendingHumanInput: () => state.input }))
const renameSession = vi.fn()
vi.mock("@/hooks/useSessionNames", () => ({ useSessionNames: () => ({ names: {}, rename: renameSession }) }))
vi.mock("@/hooks/useProjectNames", () => ({ useProjectNames: () => ({ names: {} }) }))
vi.mock("@/hooks/useListedPermissions", () => ({ useListedPermissions: () => () => ({ canInteract: state.canInteract }) }))
vi.mock("@/components/ProjectSwitcherList", () => ({
  ProjectSwitcherList: ({ onNewFolder, initialView, selectsOnly }: { onNewFolder: (cwd: string) => void; initialView?: string; selectsOnly?: boolean }) => (
    <button type="button" onClick={() => onNewFolder("/home/me/site")}>Pick from {initialView}{selectsOnly ? ", select only" : ""}</button>
  ),
  useProjectList: () => [],
}))
vi.mock("@/components/ChatInput/ChatInputSettings", () => ({
  ChatInputSettings: ({ agentKind, selectedModel, instanceId, onProviderChange, canChangeAgent, permissionMode, onPermissionModeChange, trailingExtra }: {
    trailingExtra?: import("react").ReactNode
    agentKind: ProviderAccount["agent"]
    instanceId?: string
    canChangeAgent?: boolean
    selectedModel: string
    onProviderChange?: (kind: ProviderAccount["agent"], id: string) => void
    permissionMode?: string
    onPermissionModeChange?: (mode: "acceptEdits") => void
  }) => (
    <>
      {trailingExtra}
      <AgentAccountPicker kind={agentKind} instanceId={instanceId ?? "default"} onChange={onProviderChange} canChangeAgent={canChangeAgent} isNewSession />
      <button type="button" onClick={() => onProviderChange?.("codex", "default")}>Model {agentKind} {selectedModel || "default"}</button>
      {permissionMode && <button type="button" onClick={() => onPermissionModeChange?.("acceptEdits")}>Access {permissionMode}</button>}
    </>
  ),
}))
import { HOVER_PREFETCH_MS } from "@/components/LiveSessions/useHoverPrefetch"
import { MissionHome } from "../MissionHome"
import { _resetAgentAvailabilityForTests } from "@/lib/agents/availability"

const row = (sessionId: string, overrides: Partial<ActiveSessionInfo> = {}): ActiveSessionInfo => ({
  sessionId, dirName: "-workspace", fileName: `${sessionId}.jsonl`, projectShortName: "workspace", cwd: "/workspace",
  lastModified: new Date().toISOString(), size: 1, customTitle: sessionId, ...overrides,
})
const start = (sent = true) => ({
  defaultAgentKind: "claude" as const,
  model: { selectedModel: "", onModelChange: vi.fn(), selectedEffort: "", onEffortChange: vi.fn() },
  onStart: vi.fn(async () => sent),
})
const projectChip = (name: string) => within(screen.getByRole("group", { name: "Projects" })).getByRole("button", { name })
const permission = (sessionId: string, requestId: string, timestamp = 1) => ({
  sessionId, requestId, timestamp, toolName: "Bash", summary: "bun test",
})

beforeEach(() => {
  localStorage.clear()
  renameSession.mockClear()
  openAgentCheck.mockClear()
  state.nativePending = false
  state.inventoryLoading = false
  state.processes = []
  state.agents = null
  state.accounts = []
  state.sessions = [row("lead"), row("lane", { crew: { rootId: "lead", parentId: "lead", startedAt: 1 } })]
  state.canInteract = true
  state.input = {
    permissionsBySession: new Map(), questionsBySession: new Map(), elicitationsBySession: new Map(), dialogsBySession: new Map(),
    awaitingPermission: new Set(), awaitingQuestion: new Set(), awaitingElicitation: new Set(), awaitingDialog: new Set(), awaitingPlan: new Set(),
    responding: new Set(), refresh: vi.fn(), respond: vi.fn().mockResolvedValue(undefined),
    answerQuestion: vi.fn(), answerElicitation: vi.fn(), answerDialog: vi.fn(),
  }
})

describe("MissionHome", () => {
  it("starts a conversation in the selected named account and keeps the selected folder", async () => {
    state.sessions = [row("lead")]
    state.accounts = [
      { id: "work", agent: "claude", label: "Work" },
      { id: "retired", agent: "claude", label: "Retired", retired: true },
      { id: "other", agent: "codex", label: "Another agent" },
    ]
    const user = userEvent.setup()
    const launch = { ...start(), onUsageAccountChange: vi.fn() }
    const home = () => <MissionHome onOpenSession={vi.fn()} start={launch} />
    const { unmount } = render(home())
    await user.click(screen.getByRole("button", { name: /^Connection:/ }))
    expect(screen.queryByRole("radio", { name: /Retired/ })).not.toBeInTheDocument()
    expect(screen.getByRole("radio", { name: /Another agent/ })).toBeInTheDocument()
    await user.click(await screen.findByRole("radio", { name: /Claude Code · Work/ }))
    expect(launch.onUsageAccountChange).toHaveBeenLastCalledWith({
      agentKind: "claude",
      instanceId: "work",
    })
    expect(screen.getByRole("button", { name: /^Connection:/ })).toHaveTextContent("Work")
    fireEvent.change(screen.getByRole("textbox", { name: "First message" }), { target: { value: "Read this" } })
    await user.click(screen.getByRole("button", { name: "Start chat" }))
    expect(launch.onStart).toHaveBeenCalledExactlyOnceWith(instanceDirName("work", "-workspace"), "/workspace", "Read this", undefined, undefined, undefined)
    unmount()
    render(home())
    expect(screen.getByRole("button", { name: /^Connection:/ })).not.toHaveTextContent("Work")
  })

  it("waits for both chat lists before showing a new user's empty state", () => {
    state.sessions = []
    state.nativePending = true
    state.inventoryLoading = true
    const home = () => <MissionHome onOpenSession={vi.fn()} start={start()} freshInstall />
    const { rerender } = render(home())
    const list = screen.getByRole("region", { name: "Your sessions" })
    expect(list).toHaveAttribute("aria-busy", "true")
    expect(list).not.toHaveTextContent("Start a session and it shows up here")
    state.inventoryLoading = false
    rerender(home())
    expect(list).toHaveAttribute("aria-busy", "true")
    state.nativePending = false
    rerender(home())
    expect(list).toHaveAttribute("aria-busy", "false")
    expect(list).toHaveTextContent("Start a session and it shows up here")
  })

  it("warms the focused chat without opening it or loading chats the pointer passes", () => {
    vi.useFakeTimers()
    try {
      state.sessions = [row("selected")]
      const prefetch = vi.fn()
      const open = vi.fn()
      render(<MissionHome onOpenSession={open} onPrefetchSession={prefetch} />)
      const chat = screen.getByRole("button", { name: /^selected/ })
      fireEvent.mouseEnter(chat)
      fireEvent.mouseLeave(chat)
      vi.advanceTimersByTime(HOVER_PREFETCH_MS)
      expect(prefetch).not.toHaveBeenCalled()
      fireEvent.focus(chat)
      vi.advanceTimersByTime(HOVER_PREFETCH_MS)
      expect(prefetch).toHaveBeenCalledExactlyOnceWith("-workspace", "selected.jsonl")
      expect(open).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })

  it("lists roots once and opens the coordinator, keeping members in its crew", () => {
    const onOpenSession = vi.fn()
    render(<MissionHome onOpenSession={onOpenSession} />)
    const yours = screen.getByRole("region", { name: "Your sessions" })
    expect(within(yours).getAllByRole("listitem")).toHaveLength(1)
    fireEvent.click(within(yours).getByRole("button", { name: /^lead/ }))
    expect(onOpenSession).toHaveBeenCalledWith("-workspace", "lead.jsonl")
    expect(screen.getByText("Nothing is waiting on you.")).toBeInTheDocument()
    fireEvent.click(within(yours).getByRole("button", { name: "Show crew (1)" }))
    fireEvent.click(within(yours).getByRole("button", { name: "Open lane" }))
    expect(onOpenSession).toHaveBeenLastCalledWith("-workspace", "lane.jsonl")
  })

  it("names the crew members that need the user or are working and lists the rest on demand", () => {
    const member = (id: string, startedAt: number, overrides: Partial<ActiveSessionInfo> = {}) =>
      row(id, { crew: { rootId: "lead", parentId: "lead", startedAt }, ...overrides })
    state.sessions = [
      row("lead"),
      ...Array.from({ length: 200 }, (_, index) => member(`done${index}`, index)),
      member("asker", 300, { lastActivityAt: new Date(Date.now() - 60_000).toISOString() }),
      member("nested", 301, { crew: { rootId: "lead", parentId: "asker", startedAt: 301 } }),
    ]
    state.input.awaitingPermission = new Set(["asker", "nested"])
    render(<MissionHome onOpenSession={vi.fn()} />)
    const crew = screen.getByRole("group", { name: "lead crew" })
    expect(within(crew).getAllByRole("button", { name: /^Open / }).map((chip) => chip.textContent)).toEqual(["nested", "asker"])
    fireEvent.click(within(crew).getByRole("button", { name: "Show crew (202)" }))
    const list = screen.getByRole("list", { name: "lead crew members" })
    expect(within(list).getAllByRole("button")).toHaveLength(202)
    expect(within(list).getAllByRole("button")[0]).toHaveTextContent("nested · via asker")
    expect(within(list).getAllByRole("button")[0]).toHaveTextContent("needs you")
  })

  it("answers the oldest request in place and protects an in-flight keyboard answer", async () => {
    let finish!: () => void
    state.input.respond = vi.fn().mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
    state.input.permissionsBySession = new Map([
      ["lane", [permission("lane", "old", 1)]], ["lead", [permission("lead", "new", 2)]],
    ])
    render(<MissionHome onOpenSession={vi.fn()} />)
    const queue = screen.getByRole("region", { name: "Needs you" })
    expect(within(queue).getByText("1 of 2")).toBeInTheDocument()
    fireEvent.keyDown(queue, { key: "Enter" })
    fireEvent.keyDown(queue, { key: "Enter" })
    expect(state.input.respond).toHaveBeenCalledExactlyOnceWith("lane", "old", "allow")
    finish()
  })

  it("moves and opens with the keyboard, without taking shortcuts from an answer field", () => {
    state.input.permissionsBySession = new Map([["lane", [permission("lane", "old")]], ["lead", [permission("lead", "new", 2)]]])
    const onOpenSession = vi.fn()
    render(<MissionHome onOpenSession={onOpenSession} />)
    const queue = screen.getByRole("region", { name: "Needs you" })
    fireEvent.keyDown(queue, { key: "j" })
    expect(within(queue).getByText("2 of 2")).toBeInTheDocument()
    fireEvent.keyDown(queue, { key: "o" })
    expect(onOpenSession).toHaveBeenCalledWith("-workspace", "lead.jsonl")
    const field = document.createElement("textarea")
    queue.append(field)
    fireEvent.keyDown(field, { key: "k" })
    expect(within(queue).getByText("2 of 2")).toBeInTheDocument()
    field.remove()
  })

  it("excludes requests the caller cannot answer, including unlisted sessions", () => {
    state.canInteract = false
    state.input.permissionsBySession = new Map([["unlisted", [permission("unlisted", "p")]]])
    render(<MissionHome onOpenSession={vi.fn()} />)
    expect(screen.getByText("Nothing is waiting on you.")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Allow" })).not.toBeInTheDocument()
  })

  it("defaults Enter to deny when the provider requests it", () => {
    state.input.permissionsBySession = new Map([["lane", [{ ...permission("lane", "p"), defaultToNo: true }]]])
    render(<MissionHome onOpenSession={vi.fn()} />)
    fireEvent.keyDown(screen.getByRole("region", { name: "Needs you" }), { key: "Enter" })
    expect(state.input.respond).toHaveBeenCalledWith("lane", "p", "deny")
  })

  it("starts a session in the latest project with the message typed on the home", async () => {
    const starter = start()
    render(<MissionHome onOpenSession={vi.fn()} start={starter} />)
    expect(projectChip("workspace")).toHaveAttribute("aria-pressed", "true")
    expect(screen.getByRole("button", { name: "Model claude default" })).toBeInTheDocument()
    const field = screen.getByRole("textbox", { name: "First message" })
    expect(screen.getByRole("button", { name: "Start chat" })).toBeDisabled()
    fireEvent.change(field, { target: { value: "  fix the login form \n" } })
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true })
    expect(starter.onStart).not.toHaveBeenCalled()
    fireEvent.keyDown(field, { key: "Enter" })
    expect(starter.onStart).toHaveBeenCalledExactlyOnceWith("-workspace", "/workspace", "fix the login form", undefined, undefined, undefined)
    await waitFor(() => expect(field).toHaveValue(""))
  })

  it("does not submit the same new chat twice and keeps the draft on failure", async () => {
    let settle!: (sent: boolean) => void
    const starter = { ...start(), onStart: vi.fn(() => new Promise<boolean>((resolve) => { settle = resolve })) }
    render(<MissionHome onOpenSession={vi.fn()} start={starter} />)
    const field = screen.getByRole("textbox", { name: "First message" })
    fireEvent.change(field, { target: { value: "Keep this draft" } })
    fireEvent.keyDown(field, { key: "Enter" })
    expect(screen.getByRole("button", { name: "Starting…" })).toBeDisabled()
    fireEvent.keyDown(field, { key: "Enter" })
    expect(starter.onStart).toHaveBeenCalledOnce()
    settle(false)
    expect(await screen.findByRole("alert")).toHaveTextContent("Your draft is still here")
    expect(field).toHaveValue("Keep this draft")
    expect(screen.getByRole("button", { name: "Start chat" })).toBeEnabled()
  })

  it("says before sending that the project's agent is not installed", async () => {
    _resetAgentAvailabilityForTests()
    state.fetchProviderUpdates.mockResolvedValueOnce([{ provider: "claude", installed: false }])
    render(<MissionHome onOpenSession={vi.fn()} start={start()} />)
    expect(await screen.findByText("Claude Code isn't installed on this computer.")).toBeInTheDocument()
    _resetAgentAvailabilityForTests()
  })

  it("keeps the typed message when the session could not start", async () => {
    const starter = start(false)
    render(<MissionHome onOpenSession={vi.fn()} start={starter} />)
    const field = screen.getByRole("textbox", { name: "First message" })
    fireEvent.change(field, { target: { value: "fix the login form" } })
    fireEvent.keyDown(field, { key: "Enter" })
    await waitFor(() => expect(starter.onStart).toHaveResolved())
    expect(field).toHaveValue("fix the login form")
  })

  it("sends pasted images with the first message, even without text", async () => {
    class Reader {
      onload?: () => void
      result = "data:image/png;base64,eA=="
      readAsDataURL() { queueMicrotask(() => this.onload?.()) }
    }
    class Picture {
      onload?: () => void
      width = 20
      height = 10
      set src(_: string) { queueMicrotask(() => this.onload?.()) }
    }
    vi.stubGlobal("FileReader", Reader)
    vi.stubGlobal("Image", Picture)
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage() {} } as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,cG5n")
    try {
      const starter = start()
      render(<MissionHome onOpenSession={vi.fn()} start={starter} />)
      const field = screen.getByRole("textbox", { name: "First message" })
      const file = new File(["png"], "shot.png", { type: "image/png" })
      fireEvent.paste(field, { clipboardData: { items: [{ type: "image/png", getAsFile: () => file }] } })
      expect(await screen.findByRole("img", { name: "Upload 1" })).toHaveAttribute("src", "data:image/png;base64,cG5n")
      fireEvent.keyDown(field, { key: "Enter" })
      expect(starter.onStart).toHaveBeenCalledExactlyOnceWith("-workspace", "/workspace", "", [{ data: "cG5n", mediaType: "image/png" }], undefined, undefined)
      await waitFor(() => expect(screen.queryByRole("img", { name: "Upload 1" })).not.toBeInTheDocument())
    } finally {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  })

  it("starts in the same folder with another agent when the picker switches provider", () => {
    const starter = start()
    render(<MissionHome onOpenSession={vi.fn()} start={starter} />)
    fireEvent.click(screen.getByRole("button", { name: "Model claude default" }))
    expect(screen.getByRole("button", { name: "Model codex default" })).toBeInTheDocument()
    expect(projectChip("workspace")).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(screen.getByRole("button", { name: "Set goal" }))
    fireEvent.change(screen.getByLabelText("Long-running goal"), { target: { value: "Finish the audit" } })
    const field = screen.getByRole("textbox", { name: "First message" })
    fireEvent.change(field, { target: { value: "hello" } })
    fireEvent.keyDown(field, { key: "Enter" })
    expect(starter.onStart).toHaveBeenCalledExactlyOnceWith(expect.not.stringMatching(/^-workspace$/), "/workspace", "hello", undefined, undefined, "Finish the audit")
  })

  it("starts from just the goal when no separate first message is needed", () => {
    const starter = start()
    render(<MissionHome onOpenSession={vi.fn()} start={starter} />)
    fireEvent.click(screen.getByRole("button", { name: "Model claude default" }))
    fireEvent.click(screen.getByRole("button", { name: "Set goal" }))
    fireEvent.change(screen.getByLabelText("Long-running goal"), { target: { value: "  Audit  " } })
    fireEvent.click(screen.getByRole("button", { name: "Start chat" }))
    expect(starter.onStart).toHaveBeenCalledExactlyOnceWith(expect.any(String), "/workspace", "Audit", undefined, undefined, "Audit")
  })

  it("keeps an oversized goal editable and blocks starting the chat", () => {
    const starter = start()
    render(<MissionHome onOpenSession={vi.fn()} start={starter} />)
    fireEvent.click(screen.getByRole("button", { name: "Model claude default" }))
    fireEvent.click(screen.getByRole("button", { name: "Set goal" }))
    const field = screen.getByLabelText("Long-running goal")
    const objective = "x".repeat(4_003)
    fireEvent.change(field, { target: { value: objective } })
    expect(field).toHaveValue(objective)
    expect(field).toHaveAccessibleDescription(/Shorten by 3/)
    const submit = screen.getByRole("button", { name: "Start chat" })
    expect(submit).toBeDisabled()
    fireEvent.keyDown(screen.getByRole("textbox", { name: "First message" }), { key: "Enter" })
    expect(starter.onStart).not.toHaveBeenCalled()
  })

  it("keeps the project shown when typing began, even as sessions reorder", () => {
    const starter = start()
    const { rerender } = render(<MissionHome onOpenSession={vi.fn()} start={starter} />)
    const field = screen.getByRole("textbox", { name: "First message" })
    fireEvent.change(field, { target: { value: "ship it" } })
    state.sessions = [row("newer", { dirName: "-elsewhere", cwd: "/elsewhere", lastModified: new Date(Date.now() + 60_000).toISOString() }), ...state.sessions]
    rerender(<MissionHome onOpenSession={vi.fn()} start={starter} />)
    expect(projectChip("workspace")).toHaveAttribute("aria-pressed", "true")
    expect(projectChip("elsewhere")).toHaveAttribute("aria-pressed", "false")
    fireEvent.keyDown(field, { key: "Enter" })
    expect(starter.onStart).toHaveBeenCalledExactlyOnceWith("-workspace", "/workspace", "ship it", undefined, undefined, undefined)
  })

  it("switches where the session starts from a recent-project chip", () => {
    state.sessions = [row("here"), row("there", { dirName: "-elsewhere", cwd: "/elsewhere", lastModified: new Date(Date.now() - 60_000).toISOString() })]
    const starter = start()
    render(<MissionHome onOpenSession={vi.fn()} start={starter} />)
    expect(projectChip("workspace")).toHaveAttribute("aria-pressed", "true")
    fireEvent.click(projectChip("elsewhere"))
    expect(projectChip("elsewhere")).toHaveAttribute("aria-pressed", "true")
    expect(projectChip("workspace")).toHaveAttribute("aria-pressed", "false")
    expect(screen.getByRole("button", { name: "Other project" })).toBeInTheDocument()
    const field = screen.getByRole("textbox", { name: "First message" })
    fireEvent.change(field, { target: { value: "go" } })
    fireEvent.keyDown(field, { key: "Enter" })
    expect(starter.onStart).toHaveBeenCalledExactlyOnceWith("-elsewhere", "/elsewhere", "go", undefined, undefined, undefined)
  })

  it("marks rows whose session or crew is working or waiting", () => {
    state.sessions = [row("lead"), row("lane", { crew: { rootId: "lead", parentId: "lead", startedAt: 1 } }), row("quiet")]
    state.input.permissionsBySession = new Map([["lane", [permission("lane", "p")]]])
    state.input.awaitingPermission = new Set(["lane"])
    render(<MissionHome onOpenSession={vi.fn()} />)
    const yours = screen.getByRole("region", { name: "Your sessions" })
    const leadRow = within(yours).getByRole("button", { name: /^lead/ })
    expect(leadRow.querySelector(".bg-warning")).not.toBeNull()
    expect(within(yours).getByRole("button", { name: /^quiet/ }).querySelector(".bg-warning, .bg-success")).toBeNull()
  })

  it("suggests the checkout a worktree session belongs to", () => {
    state.sessions = [row("wt", { dirName: "-repo--worktrees-feature", cwd: "/repo/.worktrees/feature" })]
    const starter = start()
    render(<MissionHome onOpenSession={vi.fn()} start={starter} />)
    expect(projectChip("repo")).toHaveAttribute("aria-pressed", "true")
    fireEvent.change(screen.getByRole("textbox", { name: "First message" }), { target: { value: "hi" } })
    fireEvent.keyDown(screen.getByRole("textbox", { name: "First message" }), { key: "Enter" })
    expect(starter.onStart).toHaveBeenCalledExactlyOnceWith("-repo", "/repo", "hi", undefined, undefined, undefined)
  })

  it("offers to open a folder, straight in the folder browser, when no session suggests one", async () => {
    state.sessions = []
    render(<MissionHome onOpenSession={vi.fn()} start={start()} />)
    fireEvent.click(screen.getByRole("button", { name: "Open a folder…" }))
    fireEvent.click(await screen.findByRole("button", { name: "Pick from folders, select only" }))
    expect(projectChip("site")).toHaveAttribute("aria-pressed", "true")
    // The model and access chips show before a folder is chosen, too.
    expect(screen.getByRole("button", { name: /^Model claude/ })).toBeInTheDocument()
  })

  it("keeps access chosen here as the next session's draft, per agent, and starts with it", () => {
    const starter = start()
    render(<MissionHome onOpenSession={vi.fn()} start={{
      ...starter,
      // Only a read of each agent's default: the home has no way to change the stored access.
      model: { ...starter.model, permissionModeFor: () => "default" as const },
    }} />)

    fireEvent.click(screen.getByRole("button", { name: "Access default" }))
    expect(screen.getByRole("button", { name: "Access acceptEdits" })).toBeInTheDocument()

    // Another agent has its own draft: Claude's choice does not start Codex.
    fireEvent.click(screen.getByRole("button", { name: /^Model claude/ }))
    expect(screen.getByRole("button", { name: "Access default" })).toBeInTheDocument()

    const field = screen.getByRole("textbox", { name: "First message" })
    fireEvent.change(field, { target: { value: "fix the login form" } })
    fireEvent.keyDown(field, { key: "Enter" })
    expect(starter.onStart).toHaveBeenCalledExactlyOnceWith(expect.not.stringMatching(/^-workspace$/), "/workspace", "fix the login form", undefined, undefined, undefined)
  })

  it("starts the session with the access chosen for its agent", () => {
    const starter = start()
    render(<MissionHome onOpenSession={vi.fn()} start={{
      ...starter,
      model: { ...starter.model, permissionModeFor: () => "default" as const },
    }} />)

    fireEvent.click(screen.getByRole("button", { name: "Access default" }))
    const field = screen.getByRole("textbox", { name: "First message" })
    fireEvent.change(field, { target: { value: "fix the login form" } })
    fireEvent.keyDown(field, { key: "Enter" })
    expect(starter.onStart).toHaveBeenCalledExactlyOnceWith("-workspace", "/workspace", "fix the login form", undefined, "acceptEdits", undefined)
  })

  it("makes starting a chat and returning to recent work visible", () => {
    render(<MissionHome onOpenSession={vi.fn()} start={start()} />)
    expect(screen.getByRole("heading", { name: "Mission Control" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "New chat" })).toBeVisible()
    expect(screen.getByRole("heading", { name: "Your sessions" })).toBeVisible()
  })

  it("counts only the agents of sessions listed here as running", () => {
    state.sessions = [row("lead", { isActive: true }), row("runtime-only", { isActive: true }), row("idle")]
    state.processes = [{ pid: 1, sessionId: "lead" }, { pid: 2, sessionId: "someone-elses" }, { pid: 3, sessionId: null }]
    render(<MissionHome onOpenSession={vi.fn()} />)
    expect(screen.getByText("2 agents running")).toBeInTheDocument()
  })

  describe("on a new install", () => {
    const agent = (displayName: string, signedIn: boolean | "unknown", installed = true) => ({
      kind: "claude", displayName, binary: installed ? { path: "/bin/x", source: "path" } : null,
      unlaunchableChoice: null, version: "1", signedIn, install: { page: "", command: "" }, signIn: null,
    })

    beforeEach(() => {
      state.sessions = []
    })

    it("leads with getting started, ticking each step from real state", async () => {
      state.agents = [agent("Claude Code", true)]
      render(<MissionHome onOpenSession={vi.fn()} start={start()} freshInstall />)
      const guide = screen.getByRole("region", { name: "Get started" })
      expect(guide).toHaveTextContent("Cogpit lets an AI coding agent work on a project folder on your computer")
      expect(within(guide).getByText("Claude Code is ready.")).toBeInTheDocument()
      expect(within(guide).getAllByLabelText("Done")).toHaveLength(1)
      expect(within(guide).getByRole("link", { name: /first-session guide/ })).toHaveAttribute("href", expect.stringContaining("docs/first-session.md"))

      fireEvent.click(within(guide).getByRole("button", { name: "Check agent setup" }))
      expect(openAgentCheck).toHaveBeenCalledOnce()

      // The guide holds the folder button; the empty project row does not repeat it.
      expect(screen.queryByRole("group", { name: "Projects" })).not.toBeInTheDocument()
      fireEvent.click(within(guide).getByRole("button", { name: "Open a folder…" }))
      fireEvent.click(await screen.findByRole("button", { name: /Pick from folders/ }))
      expect(within(guide).getByText("site")).toBeInTheDocument()
      expect(within(guide).getAllByLabelText("Done")).toHaveLength(2)
      expect(projectChip("site")).toHaveAttribute("aria-pressed", "true")
    })

    it("says what is missing when no agent is ready", () => {
      state.agents = [agent("Claude Code", false)]
      const { unmount } = render(<MissionHome onOpenSession={vi.fn()} start={start()} freshInstall />)
      expect(screen.getByText("Claude Code is installed. Sign in to use it.")).toBeInTheDocument()
      expect(screen.queryByLabelText("Done")).not.toBeInTheDocument()
      unmount()

      state.agents = [agent("Claude Code", false, false)]
      render(<MissionHome onOpenSession={vi.fn()} start={start()} freshInstall />)
      expect(screen.getByText("No coding agent found on this computer yet.")).toBeInTheDocument()
    })

    it("checks the agents again when the person comes back to the window", () => {
      state.agents = [agent("Claude Code", false)]
      render(<MissionHome onOpenSession={vi.fn()} start={start()} freshInstall />)
      window.dispatchEvent(new Event("focus"))
      expect(state.recheck).toHaveBeenCalled()
    })

    it("fills the composer with an example first task", () => {
      render(<MissionHome onOpenSession={vi.fn()} start={start()} freshInstall />)
      const examples = screen.getByRole("group", { name: "Example tasks" })
      fireEvent.click(within(examples).getByRole("button", { name: /^Explain what this project does/ }))
      const field = screen.getByRole("textbox", { name: "First message" })
      expect(field).toHaveValue("Explain what this project does and how its files are organized.")
      expect(field).toHaveFocus()
    })

    it("stays dismissed once dismissed", () => {
      const { unmount } = render(<MissionHome onOpenSession={vi.fn()} start={start()} freshInstall />)
      fireEvent.click(screen.getByRole("button", { name: "Dismiss getting started" }))
      expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument()
      expect(screen.queryByRole("group", { name: "Example tasks" })).not.toBeInTheDocument()
      unmount()
      render(<MissionHome onOpenSession={vi.fn()} start={start()} freshInstall />)
      expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument()
    })

    it("goes away once the first session exists", () => {
      state.sessions = [row("first")]
      render(<MissionHome onOpenSession={vi.fn()} start={start()} freshInstall />)
      expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument()
    })
  })

  it("never shows getting started on an install from before", () => {
    state.sessions = []
    render(<MissionHome onOpenSession={vi.fn()} start={start()} />)
    expect(screen.queryByRole("region", { name: "Get started" })).not.toBeInTheDocument()
    expect(screen.queryByRole("group", { name: "Example tasks" })).not.toBeInTheDocument()
  })

  it("searches every session, including ones too old to list, and clears with Escape", () => {
    const old = new Date(Date.now() - 30 * 86_400_000).toISOString()
    state.sessions = [row("lead"), row("today"), row("recent"), row("ancient", { lastModified: old, lastActivityAt: old, lastUserMessage: "migrate billing" })]
    render(<MissionHome onOpenSession={vi.fn()} />)
    const yours = screen.getByRole("region", { name: "Your sessions" })
    expect(within(yours).queryByRole("button", { name: /^ancient/ })).not.toBeInTheDocument()
    fireEvent.keyDown(window, { key: "/" })
    const search = screen.getByRole("searchbox", { name: "Search sessions" })
    expect(search).toHaveFocus()
    fireEvent.change(search, { target: { value: "billing" } })
    expect(within(yours).getAllByRole("listitem")).toHaveLength(1)
    expect(within(yours).getByRole("button", { name: /^ancient/ })).toBeInTheDocument()
    fireEvent.change(search, { target: { value: "nothing here" } })
    expect(within(yours).getByText("No session matches “nothing here”.")).toBeInTheDocument()
    fireEvent.keyDown(search, { key: "Escape" })
    expect(search).toHaveValue("")
    expect(within(yours).getAllByRole("listitem")).toHaveLength(3)
  })

  it("renames a session in place, saving with Enter and clearing back to its own title", () => {
    render(<MissionHome onOpenSession={vi.fn()} />)
    const yours = screen.getByRole("region", { name: "Your sessions" })
    fireEvent.click(within(yours).getByRole("button", { name: "Rename lead" }))
    const field = within(yours).getByRole("textbox", { name: "Session name" })
    expect(field).toHaveValue("lead")
    fireEvent.change(field, { target: { value: "  Payload dashboard " } })
    fireEvent.keyDown(field, { key: "Enter" })
    expect(renameSession).toHaveBeenCalledExactlyOnceWith("lead", "Payload dashboard")
    expect(within(yours).queryByRole("textbox", { name: "Session name" })).not.toBeInTheDocument()

    fireEvent.click(within(yours).getByRole("button", { name: "Rename lead" }))
    fireEvent.change(within(yours).getByRole("textbox", { name: "Session name" }), { target: { value: "" } })
    fireEvent.blur(within(yours).getByRole("textbox", { name: "Session name" }))
    expect(renameSession).toHaveBeenLastCalledWith("lead", "")
  })

  it("drops a rename with Escape and never opens the session while editing", () => {
    const onOpenSession = vi.fn()
    render(<MissionHome onOpenSession={onOpenSession} />)
    const yours = screen.getByRole("region", { name: "Your sessions" })
    fireEvent.click(within(yours).getByRole("button", { name: "Rename lead" }))
    const field = within(yours).getByRole("textbox", { name: "Session name" })
    fireEvent.change(field, { target: { value: "nope" } })
    fireEvent.keyDown(field, { key: "Escape" })
    expect(renameSession).not.toHaveBeenCalled()
    expect(onOpenSession).not.toHaveBeenCalled()
    expect(within(yours).getByRole("button", { name: /^lead/ })).toBeInTheDocument()
  })
})
