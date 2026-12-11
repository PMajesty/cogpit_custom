import { afterEach, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { authFetch } from "@/lib/auth"
import { CuriousModeButton } from "../CuriousModeButton"

vi.mock("@/lib/auth", () => ({ authFetch: vi.fn() }))
afterEach(() => { cleanup(); vi.resetAllMocks() })

it("keeps a new chat's preference in its draft", () => {
  const change = vi.fn()
  render(<CuriousModeButton enabled={false} onChange={change} />)
  fireEvent.click(screen.getByRole("button", { name: "Curious mode" }))
  expect(change).toHaveBeenCalledWith(true)
  expect(authFetch).not.toHaveBeenCalled()
})

it("restores and toggles only the current chat, retaining the last confirmed state on failure", async () => {
  vi.mocked(authFetch).mockResolvedValueOnce(Response.json({ enabled: true }))
    .mockResolvedValueOnce(Response.json({ enabled: false }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
  render(<CuriousModeButton sessionId="i-work__thread" />)
  const button = screen.getByRole("button", { name: "Curious mode" })
  await waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("true"))
  fireEvent.click(button)
  await waitFor(() => expect(button.getAttribute("aria-pressed")).toBe("false"))
  expect(authFetch).toHaveBeenCalledWith("/api/curious-mode/i-work__thread", expect.objectContaining({ method: "PUT", body: '{"enabled":false}' }))
  fireEvent.click(button)
  await screen.findByRole("alert")
  expect(button.getAttribute("aria-pressed")).toBe("false")
})
