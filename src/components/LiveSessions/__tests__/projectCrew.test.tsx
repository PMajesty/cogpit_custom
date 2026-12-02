import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { CodexProjectList } from "@/lib/agents/CodexProjectList"
import type { ActiveSessionInfo } from "../types"

vi.mock("@/contexts/DevicePaneContext", async (original) => ({
  ...await original<typeof import("@/contexts/DevicePaneContext")>(),
  useDeviceScopedKey: (key: string) => key,
}))

const lead: ActiveSessionInfo = { sessionId: "lead", dirName: "test-root", fileName: "lead.jsonl", customTitle: "porter", cwd: "/work/lead", projectShortName: "lead", size: 0, lastModified: "" }
const worker: ActiveSessionInfo = { ...lead, sessionId: "worker", dirName: "test-worker", fileName: "worker.jsonl", customTitle: "Pathing check", cwd: "/work/worker", crew: { rootId: "lead", parentId: "lead", startedAt: 1 } }
const data = { projects: [{ path: "/work", label: "Work" }], pinned: [], threads: {}, names: {}, archived: {}, kept: {} }
const common = { data, sessions: [lead, worker], activeSessionKey: null, procBySession: new Map(), killingPids: new Set<number>(), newlyCompleted: new Set<string>(), sessionNames: {}, projectNames: {} }

afterEach(() => { cleanup(); localStorage.clear() })

it("keeps the owner's name and navigation when pinning puts the parent in another section", () => {
  const onSelectSession = vi.fn()
  render(<CodexProjectList {...common} isPinned={session => session.sessionId === "lead"} onSelectSession={onSelectSession} />)
  expect(screen.queryByText("Another session")).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "Open porter, which started this session" }))
  expect(onSelectSession).toHaveBeenCalledWith("test-root", "lead.jsonl")
})

it("uses live worker status in the parent's group and respects ungrouped navigation", () => {
  const props = { ...common, onSelectSession: vi.fn(), memberStatusOf: () => ({ state: "working" as const }) }
  const { rerender } = render(<CodexProjectList {...props} />)
  expect(screen.getByRole("button", { name: "Show crew: Crew of 1, 1 working" })).toBeInTheDocument()
  rerender(<CodexProjectList {...props} groupCrews={false} />)
  expect(screen.getByRole("button", { name: "Open porter, which started this session" })).toBeInTheDocument()
})
