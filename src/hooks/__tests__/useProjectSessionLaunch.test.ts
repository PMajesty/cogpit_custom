import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { defaultPermissions } from "@/lib/permissions"
import { descriptorFor, type AgentKind } from "@/lib/agents"
import { instanceDirName } from "../../../shared/session/instances"

const encodeCodexDirName = (cwd: string) => descriptorFor("codex").dirName.encode(cwd)
import type { SessionAction } from "@/hooks/useSessionState"

vi.mock("@/lib/auth", () => ({
  authFetch: vi.fn(),
}))

import { useProjectSessionLaunch } from "@/hooks/useProjectSessionLaunch"
import { authFetch } from "@/lib/auth"
import { __resetProjectsStoreForTest } from "@/lib/projectsStore"

const mockAuthFetch = vi.mocked(authFetch)
const dispatch = vi.fn<(action: SessionAction) => void>()
const onModelRejected = vi.fn<(model: string) => void>()

const baseOptions = {
  permissionsConfig: defaultPermissions(false),
  dispatch,
  sessions: { openSession: vi.fn(), prefetchSession: vi.fn(), reloadCurrent: vi.fn(), leave: vi.fn(), suspend: vi.fn(), resume: vi.fn(), showing: vi.fn(() => null) },
  isMobile: false,
  defaultAgentKind: "claude" as AgentKind,
  pendingDirName: null as string | null,
  pendingCwd: null as string | null,
  model: "",
  effort: "high",
  fastMode: false,
  ultracode: false,
  mcpConfig: null as string | null,
  onModelRejected,
}

describe("useProjectSessionLaunch", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    __resetProjectsStoreForTest()
  })

  it("starts a Claude project immediately and can switch the pending project to Codex", async () => {
    const { result } = renderHook(() => useProjectSessionLaunch(baseOptions))

    await act(async () => result.current.handleStartNewSession("-repo", "/repo"))

    expect(mockAuthFetch).not.toHaveBeenCalled()
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "INIT_PENDING_SESSION",
      dirName: "-repo",
      cwd: "/repo",
      isMobile: false,
    })
    expect(result.current.pendingAgentKindChange).toEqual(expect.any(Function))

    act(() => result.current.pendingAgentKindChange?.("codex"))
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "INIT_PENDING_SESSION",
      dirName: encodeCodexDirName("/repo"),
      cwd: "/repo",
      isMobile: false,
    })
  })

  it("normalizes a stale Claude dirName to the supplied cwd", async () => {
    const { result } = renderHook(() => useProjectSessionLaunch(baseOptions))

    await act(async () => result.current.handleStartNewSession(
      "-repo--claude-worktrees-feature",
      "/repo",
    ))

    expect(mockAuthFetch).not.toHaveBeenCalled()
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "INIT_PENDING_SESSION",
      dirName: "-repo",
      cwd: "/repo",
      isMobile: false,
    })
  })

  it("keeps the first-turn goal and sends on the selected account", async () => {
    const dirName = encodeCodexDirName("/repo")
    const scoped = instanceDirName("work", dirName)
    mockAuthFetch.mockResolvedValue(new Response("[]", { status: 200 }))
    const { result } = renderHook(() => useProjectSessionLaunch(baseOptions))
    await act(async () => result.current.handleStartNewSession(dirName, "/repo"))
    act(() => result.current.setInitialGoal("Inspect the repository"))
    act(() => result.current.pendingAccountChange?.("work"))
    expect(result.current.initialGoal).toBe("Inspect the repository")
    expect(dispatch).toHaveBeenLastCalledWith({ type: "SET_PENDING_DIR_NAME", dirName: scoped })

    mockAuthFetch.mockResolvedValue(new Response(JSON.stringify({ error: "Fixture stopped before launch" }), { status: 400 }))
    await act(async () => result.current.createAndSend("First turn"))
    const call = mockAuthFetch.mock.calls.find(([url]) => url === "/api/create-and-send")
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({ dirName: scoped, message: "First turn" })
  })

  it("prefers an explicit choice, then the project default, then the last connection", async () => {
    mockAuthFetch.mockImplementation(async () => Response.json([]))
    localStorage.setItem("cogpit-connections:last", "codex:work")
    localStorage.setItem("cogpit-connections:project:/pinned", "claude:private")
    const { result } = renderHook(() => useProjectSessionLaunch(baseOptions))
    await act(async () => result.current.handleStartNewFolder("/repo"))
    expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({
      dirName: instanceDirName("work", encodeCodexDirName("/repo")),
    }))
    await act(async () => result.current.handleStartNewSession("-pinned", "/pinned/"))
    expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({
      dirName: instanceDirName("private", "-pinned"),
    }))
    await act(async () => result.current.handleStartNewSession("-pinned", "/pinned", true))
    expect(dispatch).toHaveBeenLastCalledWith(expect.objectContaining({ dirName: "-pinned" }))
  })

  it("does not reuse a programmatic draft change without a picker selection", async () => {
    mockAuthFetch.mockImplementation(async () => Response.json([]))
    const first = renderHook(() => useProjectSessionLaunch(baseOptions))
    await act(async () => first.result.current.handleStartNewSession(encodeCodexDirName("/repo"), "/repo"))
    act(() => first.result.current.pendingAccountChange?.("work"))
    first.unmount()

    const { result } = renderHook(() => useProjectSessionLaunch(baseOptions))
    await act(async () => result.current.handleStartNewSession("-next", "/next"))
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "INIT_PENDING_SESSION", dirName: "-next", cwd: "/next", isMobile: false,
    })
    act(() => result.current.pendingAgentKindChange?.("codex"))
    const dirName = encodeCodexDirName("/next")
    const namedProject = instanceDirName("work", dirName)
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "INIT_PENDING_SESSION", dirName, cwd: "/next", isMobile: false,
    })
    await act(async () => result.current.handleStartNewSession(dirName, "/next"))
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "INIT_PENDING_SESSION", dirName, cwd: "/next", isMobile: false,
    })
    act(() => result.current.pendingAccountChange?.("default"))
    await act(async () => result.current.handleStartNewSession(namedProject, "/next"))
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "INIT_PENDING_SESSION", dirName: namedProject, cwd: "/next", isMobile: false,
    })
  })

  it("resolves the Claude peer before starting a Codex project", async () => {
    mockAuthFetch.mockResolvedValue(new Response(JSON.stringify([
      { dirName: encodeCodexDirName("/repo"), path: "/repo" },
      { dirName: "-repo", path: "/repo/" },
    ]), { status: 200 }))
    const { result } = renderHook(() => useProjectSessionLaunch(baseOptions))

    await act(async () => result.current.handleStartNewSession(encodeCodexDirName("/repo"), "/repo"))

    expect(mockAuthFetch).toHaveBeenCalledOnce()
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "INIT_PENDING_SESSION",
      dirName: encodeCodexDirName("/repo"),
      cwd: "/repo",
      isMobile: false,
    })

    act(() => result.current.pendingAgentKindChange?.("claude"))
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "INIT_PENDING_SESSION",
      dirName: "-repo",
      cwd: "/repo",
      isMobile: false,
    })
  })

  it("caches project resolution by cwd", async () => {
    mockAuthFetch.mockResolvedValue(new Response(JSON.stringify([
      { dirName: "-repo", path: "/repo" },
    ]), { status: 200 }))
    const { result } = renderHook(() => useProjectSessionLaunch(baseOptions))
    const codexDirName = encodeCodexDirName("/repo")

    await act(async () => result.current.handleStartNewSession(codexDirName, "/repo"))
    await act(async () => result.current.handleStartNewSession(codexDirName, "/repo"))

    expect(mockAuthFetch).toHaveBeenCalledOnce()
  })

  it("still starts Codex when no matching Claude project exists, and can switch to Claude", async () => {
    mockAuthFetch.mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }))
    const { result } = renderHook(() => useProjectSessionLaunch(baseOptions))
    const codexDirName = encodeCodexDirName("/new-repo")

    await act(async () => result.current.handleStartNewSession(codexDirName, "/new-repo"))

    expect(dispatch).toHaveBeenLastCalledWith({
      type: "INIT_PENDING_SESSION",
      dirName: codexDirName,
      cwd: "/new-repo",
      isMobile: false,
    })

    act(() => result.current.pendingAgentKindChange?.("claude"))
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "INIT_PENDING_SESSION",
      dirName: "-new-repo",
      cwd: "/new-repo",
      isMobile: false,
    })
  })

  it("looks the project path up when a sidebar entry only knows the dirName", async () => {
    mockAuthFetch.mockResolvedValue(new Response(JSON.stringify([
      { dirName: "-repo", path: "/repo" },
    ]), { status: 200 }))
    const { result } = renderHook(() => useProjectSessionLaunch(baseOptions))

    await act(async () => result.current.handleStartNewSession("-repo"))

    expect(dispatch).toHaveBeenLastCalledWith({
      type: "INIT_PENDING_SESSION",
      dirName: "-repo",
      cwd: "/repo",
      isMobile: false,
    })
    expect(result.current.pendingAgentKindChange).toEqual(expect.any(Function))

    act(() => result.current.pendingAgentKindChange?.("codex"))
    expect(dispatch).toHaveBeenLastCalledWith({
      type: "INIT_PENDING_SESSION",
      dirName: encodeCodexDirName("/repo"),
      cwd: "/repo",
      isMobile: false,
    })
  })

  it("uses the configured provider for a newly selected folder", async () => {
    mockAuthFetch.mockResolvedValue(new Response(JSON.stringify([
      { dirName: "-new-repo", path: "/new/repo" },
    ]), { status: 200 }))
    const { result } = renderHook(() => useProjectSessionLaunch({
      ...baseOptions,
      defaultAgentKind: "codex",
      isMobile: true,
    }))

    act(() => result.current.handleStartNewFolder("/new/repo"))

    await waitFor(() => expect(dispatch).toHaveBeenCalledWith({
      type: "INIT_PENDING_SESSION",
      dirName: encodeCodexDirName("/new/repo"),
      cwd: "/new/repo",
      isMobile: true,
    }))
  })

  it("keeps launch callbacks and bridge refs stable across runtime-setting changes", () => {
    const { result, rerender } = renderHook(
      (options: typeof baseOptions) => useProjectSessionLaunch(options),
      { initialProps: baseOptions },
    )
    const startSession = result.current.handleStartNewSession
    const finalizedRef = result.current.sessionFinalizedRef
    const refreshRef = result.current.liveSessionsRefreshRef

    rerender({ ...baseOptions, model: "opus", effort: "xhigh" })

    expect(result.current.handleStartNewSession).toBe(startSession)
    expect(result.current.sessionFinalizedRef).toBe(finalizedRef)
    expect(result.current.liveSessionsRefreshRef).toBe(refreshRef)
  })
})
