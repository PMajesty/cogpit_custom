import { afterEach, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { authFetch } from "@/lib/auth"
import { CuriousModeButton } from "../CuriousModeButton"

vi.mock("@/lib/auth", () => ({ authFetch: vi.fn() }))
afterEach(() => { cleanup(); vi.resetAllMocks() })

it("offers the three levels in a new draft without starting a turn", async () => {
  const change = vi.fn()
  const user = userEvent.setup()
  render(<CuriousModeButton level="off" onChange={change} />)
  await user.click(screen.getByRole("button", { name: "Curiosity · Off" }))
  expect(await screen.findAllByRole("menuitemradio")).toHaveLength(4)
  expect(screen.getByRole("menuitemradio", { name: /^Off/ })).toHaveAttribute("aria-checked", "true")
  await user.click(await screen.findByRole("menuitemradio", { name: /^Max.*much longer/ }))
  expect(change).toHaveBeenCalledWith("max")
  expect(authFetch).not.toHaveBeenCalled()
})

it("restores older chats, saves the level, and retains the confirmed state on failure", async () => {
  const user = userEvent.setup()
  vi.mocked(authFetch).mockResolvedValueOnce(Response.json({ enabled: true }))
    .mockResolvedValueOnce(Response.json({ enabled: true, level: "deep" }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ enabled: false, level: "off" }))
  render(<CuriousModeButton sessionId="i-work__thread" />)
  await user.click(await screen.findByRole("button", { name: "Curiosity · Curious" }))
  await user.click(await screen.findByRole("menuitemradio", { name: /^Deep/ }))
  const trigger = await screen.findByRole("button", { name: "Curiosity · Deep" })
  expect(authFetch).toHaveBeenCalledWith("/api/curious-mode/i-work__thread", expect.objectContaining({ method: "PUT", body: '{"level":"deep"}' }))
  await user.click(trigger)
  await user.click(await screen.findByRole("menuitemradio", { name: /^Max/ }))
  await screen.findByRole("alert")
  expect(trigger).toHaveAccessibleName("Curiosity · Deep")
  await user.click(trigger)
  await user.click(await screen.findByRole("menuitemradio", { name: /^Off/ }))
  await screen.findByRole("button", { name: "Curiosity · Off" })
  expect(screen.queryByRole("alert")).toBeNull()
})
