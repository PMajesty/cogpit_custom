import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { ModelHandoffControl } from "../ModelHandoffControl"
import { authFetch, jsonFetch } from "@/lib/auth"

vi.mock("@/lib/auth", () => ({ authFetch: vi.fn(), jsonFetch: vi.fn() }))
const ready = { enabled: true, phase: "ready", preferredModel: "primary", temporaryModel: "fallback" }
beforeEach(() => {
  vi.mocked(authFetch).mockReset().mockResolvedValue(new Response(JSON.stringify(ready)))
  vi.mocked(jsonFetch).mockReset().mockResolvedValue(new Response(JSON.stringify(ready)))
})
afterEach(cleanup)

describe("model handoff controls", () => {
  it("keeps preferred selection visible during temporary work", async () => {
    vi.mocked(authFetch).mockResolvedValueOnce(new Response(JSON.stringify({ ...ready, phase: "temporary" })))
    render(<ModelHandoffControl sessionId="chat" canInteract />)
    expect(await screen.findByText("Temporary: fallback · returns to primary")).toBeInTheDocument()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })

  it("offers manual continuation and a per-chat toggle", async () => {
    render(<ModelHandoffControl sessionId="chat" canInteract />)
    fireEvent.click(await screen.findByRole("button", { name: "Continue with fallback" }))
    await waitFor(() => expect(jsonFetch).toHaveBeenCalledWith("/api/model-handoff/chat", { action: "continue" }))
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled())
    fireEvent.click(screen.getByRole("checkbox"))
    await waitFor(() => expect(jsonFetch).toHaveBeenCalledWith("/api/model-handoff/chat", { enabled: false }))
  })

  it("disables controls for read-only access and unsupported accounts", async () => {
    vi.mocked(authFetch).mockResolvedValueOnce(new Response(JSON.stringify({ ...ready, supported: false })))
    render(<ModelHandoffControl sessionId="chat" canInteract={false} />)
    expect(await screen.findByRole("checkbox")).toBeDisabled()
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })

  it("shows recovery failures and keeps an explicit restoration action", async () => {
    vi.mocked(authFetch).mockResolvedValueOnce(new Response(JSON.stringify({ ...ready, phase: "error", recoveryRequired: true, message: "Restore was not acknowledged" })))
    render(<ModelHandoffControl sessionId="chat" canInteract />)
    expect(await screen.findByRole("alert")).toHaveTextContent("Restore was not acknowledged")
    fireEvent.click(screen.getByRole("button", { name: "Restore preferred model" }))
    await waitFor(() => expect(jsonFetch).toHaveBeenCalledWith("/api/model-handoff/chat", { action: "restore" }))
  })
})
