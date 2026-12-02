import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { ModelHandoffControl } from "../ModelHandoffControl"
import { authFetch, jsonFetch } from "@/lib/auth"

vi.mock("@/lib/auth", () => ({ authFetch: vi.fn(), jsonFetch: vi.fn() }))
const ready = { enabled: true, phase: "ready", preferredModel: "primary", temporaryModel: "fallback" }
beforeEach(() => {
  vi.mocked(authFetch).mockReset().mockImplementation(async () => new Response(JSON.stringify(ready)))
  vi.mocked(jsonFetch).mockReset().mockImplementation(async () => new Response(JSON.stringify(ready)))
})
afterEach(cleanup)

describe("model handoff controls", () => {
  it("keeps preferred selection visible during temporary work", async () => {
    vi.mocked(authFetch).mockImplementation(async () => new Response(JSON.stringify({ ...ready, phase: "temporary" })))
    render(<ModelHandoffControl sessionId="chat" canInteract />)
    const indicator = await screen.findByRole("button", { name: "Automatic handoff: Using fallback" })
    expect(screen.getByRole("status")).toHaveTextContent("Using fallback")
    fireEvent.click(indicator)
    expect(await screen.findByText("Using fallback. Returns to primary after this segment.")).toBeInTheDocument()
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
  })

  it("offers manual continuation and a per-chat toggle", async () => {
    render(<ModelHandoffControl sessionId="chat" canInteract />)
    fireEvent.click(await screen.findByRole("button", { name: "Automatic handoff: Ready" }))
    fireEvent.click(await screen.findByRole("button", { name: "Continue with fallback" }))
    await waitFor(() => expect(jsonFetch).toHaveBeenCalledWith("/api/model-handoff/chat", { action: "continue" }))
    await waitFor(() => expect(screen.getByRole("button", { name: "Disable automatic handoff" })).toBeEnabled())
    fireEvent.click(screen.getByRole("button", { name: "Disable automatic handoff" }))
    await waitFor(() => expect(jsonFetch).toHaveBeenCalledWith("/api/model-handoff/chat", { enabled: false }))
  })

  it("disables controls for read-only access and unsupported accounts", async () => {
    vi.mocked(authFetch).mockResolvedValueOnce(new Response(JSON.stringify({ ...ready, supported: false })))
    render(<ModelHandoffControl sessionId="chat" canInteract={false} />)
    await waitFor(() => expect(screen.queryByRole("button")).not.toBeInTheDocument())
  })

  it("shows recovery failures and keeps an explicit restoration action", async () => {
    vi.mocked(authFetch).mockImplementation(async () => new Response(JSON.stringify({ ...ready, phase: "error", recoveryRequired: true, message: "Restore was not acknowledged" })))
    render(<ModelHandoffControl sessionId="chat" canInteract />)
    fireEvent.click(await screen.findByRole("button", { name: "Automatic handoff: Needs attention" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Restore was not acknowledged")
    fireEvent.click(screen.getByRole("button", { name: "Restore preferred model" }))
    await waitFor(() => expect(jsonFetch).toHaveBeenCalledWith("/api/model-handoff/chat", { action: "restore" }))
  })
  it("keeps activation details out of the composer and names readiness accessibly", async () => {
    vi.mocked(authFetch).mockResolvedValueOnce(new Response(JSON.stringify({ ...ready, phase: "pending" })))
    render(<ModelHandoffControl sessionId="chat" canInteract />)
    expect(await screen.findByRole("button", { name: "Automatic handoff: Inactive this turn" })).toBeInTheDocument()
    expect(screen.queryByText(/next send a message/)).not.toBeInTheDocument()
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument()
  })

  it("refreshes only the relevant chat on admission and keeps readiness server-confirmed", async () => {
    const fetch = vi.mocked(authFetch)
    fetch.mockResolvedValueOnce(new Response(JSON.stringify({ ...ready, phase: "pending" })))
    render(<ModelHandoffControl sessionId="chat" canInteract />)
    await screen.findByRole("button", { name: "Automatic handoff: Inactive this turn" })
    act(() => {
      window.dispatchEvent(new CustomEvent("cogpit-command-accepted", { detail: { sessionId: "other-chat" } }))
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    act(() => {
      window.dispatchEvent(new CustomEvent("cogpit-command-accepted", { detail: { sessionId: "chat" } }))
    })
    expect(await screen.findByRole("button", { name: "Automatic handoff: Ready" })).toBeVisible()
  })

})
