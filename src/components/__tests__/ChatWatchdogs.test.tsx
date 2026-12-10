import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"
import { ChatWatchdogs } from "../ChatWatchdogs"
import { WatchdogBadge, WatchdogBadges } from "../WatchdogBadge"
import { authFetch } from "@/lib/auth"
import type { ChatWatchdog } from "../../../shared/contracts/watchdogs"

vi.mock("@/lib/auth", () => ({ authFetch: vi.fn() }))
const example = { id: "watch-test", minutes: 180, message: "Review progress", nextDueAt: 180000 }
let items: ChatWatchdog[]
beforeEach(() => {
  items = []
  vi.mocked(authFetch).mockReset().mockImplementation(async (url, init) => {
    if (url === "/api/chat-watchdogs?summary=1") {
      return Response.json(items.length ? [{ sessionId: "ew-explorer", count: items.length }] : [])
    }
    expect(url).toBe("/api/chat-watchdogs?sessionId=ew-explorer")
    if (init?.method === "POST") {
      const body = JSON.parse(String(init.body))
      items = body.action === "add" ? [example] : []
    }
    return Response.json(items)
  })
})

function renderChat() {
  render(<><ChatWatchdogs sessionId="ew-explorer" /><WatchdogBadges>
    <WatchdogBadge sessionId="ew-explorer" /><WatchdogBadge sessionId="other-chat" />
  </WatchdogBadges></>)
}

it("marks only watched chats and keeps schedule details in the dialog", async () => {
  items = [example, { ...example, id: "another" }]
  renderChat()
  expect(await screen.findByRole("img", { name: "2 watchdogs scheduled" })).toBeVisible()
  expect(screen.getAllByRole("img")).toHaveLength(1)
  expect(screen.queryByText(/Next /)).toBeNull()
  expect(authFetch).not.toHaveBeenCalledWith("/api/chat-watchdogs?sessionId=ew-explorer", expect.anything())
})

it("refreshes the chat marker after adding and removing a watchdog", async () => {
  renderChat()
  fireEvent.click(screen.getByRole("button", { name: "Manage watchdogs" }))
  fireEvent.change(await screen.findByLabelText("Instruction"), { target: { value: example.message } })
  fireEvent.click(screen.getByRole("button", { name: "Add watchdog" }))
  const remove = await screen.findByRole("button", { name: "Remove" })
  expect(authFetch).toHaveBeenCalledWith("/api/chat-watchdogs?sessionId=ew-explorer", expect.objectContaining({
    body: JSON.stringify({ action: "add", minutes: 180, message: example.message }),
  }))
  expect(await screen.findByTitle("1 watchdog scheduled")).toBeInTheDocument()
  fireEvent.click(remove)
  await waitFor(() => expect(screen.queryByTitle("1 watchdog scheduled")).toBeNull())
})
