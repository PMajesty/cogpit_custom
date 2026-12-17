import { act, fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, it, vi } from "vitest"
import { ChatStatusBadges, ChatStatusProvider } from "../ChatModeBadges"
import { RecapButton } from "../RecapButton"
import { jsonFetch } from "@/lib/auth"

vi.mock("@/lib/auth", () => ({
  authFetch: async (url: string) => Response.json(url.includes("curious-mode") ? ["first", { sessionId: "third", level: "max" }] : []),
  jsonFetch: vi.fn(),
}))

it("shows independent chat badges while a recap is open or any request is pending", async () => {
  let finish!: (response: Response) => void
  vi.mocked(jsonFetch).mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const user = userEvent.setup()
  render(<ChatStatusProvider>
    <div data-testid="first"><ChatStatusBadges sessionId="first" /></div>
    <div data-testid="second"><ChatStatusBadges sessionId="second" /></div>
    <ChatStatusBadges sessionId="third" />
    <RecapButton dirName="project" fileName="thread.jsonl" sessionId="first" />
  </ChatStatusProvider>)
  const first = within(screen.getByTestId("first"))
  await first.findByRole("img", { name: "Curiosity · Curious" })
  expect(screen.getByTestId("second")).toBeEmptyDOMElement()
  expect(screen.getByTitle("Curiosity · Max")).toBeInTheDocument()
  const trigger = screen.getByRole("button", { name: "Catch me up" })
  expect(trigger).toHaveTextContent(/^$/)
  await user.click(trigger)
  expect(first.getByTitle("Catch me up active")).toBeInTheDocument()
  fireEvent.click(screen.getByRole("button", { name: "past hour" }))
  await user.keyboard("{Escape}")
  expect(first.getByTitle("Catch me up active")).toBeInTheDocument()
  expect(screen.getByTestId("second")).toBeEmptyDOMElement()
  await act(async () => finish(Response.json({ text: "Summary." })))
  expect(first.queryByTitle("Catch me up active")).toBeNull()
  expect(first.getByTitle("Curiosity · Curious")).toBeInTheDocument()
})
