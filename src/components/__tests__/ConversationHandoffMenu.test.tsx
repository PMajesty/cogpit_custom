import { useState } from "react"
import { describe, expect, it, vi } from "vitest"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { AgentAccountPicker } from "../AgentAccountPicker"
import { MobileSessionInfoBar } from "../SessionInfoBar.mobile"
import { type SessionView } from "../../../shared/session/sessionDigest"

vi.mock("../DeviceSwitcher", () => ({ DeviceSwitcher: () => null }))
vi.mock("../header-shared", () => ({ ContextMeter: () => null }))
vi.mock("@/hooks/useSessionArchive", () => ({ useSessionArchiveToggle: () => null }))
vi.mock("@/lib/auth", () => ({ authFetch: async () => ({ ok: true, json: async () => ({ instances: [], tasks: [] }) }) }))

function Host({ sessionId, readOnly = false }: { sessionId: string; readOnly?: boolean }) {
  const [open, setOpen] = useState(false)
  return <>
    <MobileSessionInfoBar session={{ sessionId, cwd: "/workspace" } as SessionView} sessionSource={null} isSubAgentView={false} isLive={false} canArchive={false} contextUsage={null} creatingSession={false} onNewSession={vi.fn()} onProviderHandoff={readOnly ? undefined : () => setOpen(true)} />
    <AgentAccountPicker kind="claude" instanceId="default" isNewSession={false} picker={{ open, onOpenChange: setOpen }} canChangeAgent onChange={readOnly ? undefined : vi.fn()} />
    <textarea aria-label="Composer" />
  </>
}

describe("connection menu", () => {
  it("opens from the mobile menu, closes without losing the composer, and replaces its owner", async () => {
    const user = userEvent.setup()
    const { rerender } = render(<Host key="source" sessionId="source" />)
    expect(screen.queryByText("Switch connection…")).not.toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Session actions" }))
    await user.click(await screen.findByRole("menuitem", { name: "Switch connection…" }))
    expect(await screen.findByRole("dialog", { name: "Choose connection" })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument())
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument())
    expect(screen.getByRole("textbox", { name: "Composer" })).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "Session actions" }))
    await user.click(await screen.findByRole("menuitem", { name: "Switch connection…" }))
    expect(await screen.findByRole("dialog")).toBeInTheDocument()
    rerender(<Host key="target" sessionId="target" />)
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    expect(screen.getAllByRole("textbox", { name: "Composer" })).toHaveLength(1)
  })

  it("has no handoff option for a read-only mobile session", async () => {
    const user = userEvent.setup()
    render(<Host sessionId="source" readOnly />)
    await user.click(screen.getByRole("button", { name: "Session actions" }))
    expect(screen.queryByRole("menuitem", { name: "Switch connection…" })).not.toBeInTheDocument()
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })
})
