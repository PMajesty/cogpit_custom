import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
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
