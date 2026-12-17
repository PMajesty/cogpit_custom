import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { instanceSessionId } from "../../../../shared/session/instances"
import { useChatPins } from "@/lib/agents/useCodexSidebar"
import { CodexProjectList } from "@/lib/agents/CodexProjectList"
import type { ActiveSessionInfo } from "../types"
import type { SessionListSharedProps } from "../SessionCardList"

vi.mock("@/contexts/DevicePaneContext", () => ({ useDeviceScopedKey: (s: string) => s }))
vi.mock("../SessionCardList", () => ({
  SessionCardList: ({ sessions, isPinned, onTogglePin }: SessionListSharedProps & { sessions: ActiveSessionInfo[] }) =>
    sessions.map(s => <button key={s.sessionId} onClick={() => onTogglePin?.(s)}>{isPinned?.(s) ? "Unpin" : "Pin"} {s.sessionId}</button>),
}))
afterEach(() => { cleanup(); localStorage.clear() })

it("keeps a named account's pin across a switch and applies unpinning on return", () => {
  const nativeId = "00000000-0000-4000-8000-000000000001"
  const first = { sessionId: instanceSessionId("first", nativeId), dirName: "instance__first__codex__x",
    fileName: nativeId + ".jsonl", cwd: "/projects/fruit", size: 0, projectShortName: "fruit", lastModified: "" }
  const second = { ...first, sessionId: instanceSessionId("second", nativeId), dirName: "instance__second__codex__x" }
  const { result, rerender } = renderHook((active: ActiveSessionInfo) => useChatPins({
    projects: [], pinned: [], threads: {}, names: {}, archived: {}, kept: {},
    switched: active === first ? [] : [{ ...second, nativeId, accounts: ["first", "second"], running: false }],
  }), { initialProps: first })
  act(() => result.current.onTogglePin(first))
  rerender(second)
  expect(result.current.isPinned(second)).toBe(true)
  act(() => result.current.onTogglePin(second))
  rerender(first)
  expect(result.current.isPinned(first)).toBe(false)
})

it("keeps a pin in one section, persists it across mounts, and restores its project", () => {
  const session: ActiveSessionInfo = { sessionId: "example", dirName: "example", fileName: "example.jsonl", cwd: "/projects/fruit", size: 0, projectShortName: "fruit", lastModified: "" }
  const props = { sessions: [session], activeSessionKey: null, procBySession: new Map(), killingPids: new Set<number>(),
    newlyCompleted: new Set<string>(), sessionNames: {}, projectNames: {}, onSelectSession: vi.fn(),
    data: { projects: [{ path: "/projects/fruit", label: "Fruit" }], pinned: [], threads: {}, names: {}, archived: {}, kept: {} } }
  function List() { return <CodexProjectList {...props} {...useChatPins(props.data)} /> }
  const first = render(<List />)
  fireEvent.click(within(screen.getByRole("region", { name: "Projects" })).getByText("Pin example"))
  expect(screen.queryByText("Pin example")).toBeNull()
  first.unmount()
  render(<List />)
  fireEvent.click(within(screen.getByRole("region", { name: "Pinned chats" })).getByText("Unpin example"))
  expect(within(screen.getByRole("region", { name: "Projects" })).getByText("Pin example")).toBeTruthy()
  expect(screen.queryByRole("region", { name: "Pinned chats" })).toBeNull()
})
