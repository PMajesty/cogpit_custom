import { act, fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { expect, it, vi } from "vitest"
import { RecapButton } from "../RecapButton"
import { jsonFetch } from "@/lib/auth"

vi.mock("@/lib/auth", () => ({ jsonFetch: vi.fn() }))

it("only generates a chosen period, keeps paragraphs and caches responses that finish out of order", async () => {
  const pending = new Map<number, (response: Response) => void>()
  vi.mocked(jsonFetch).mockImplementation((_url, body) => new Promise(resolve => {
    pending.set((body as { periodMinutes: number }).periodMinutes, resolve)
  }))
  const user = userEvent.setup()
  render(<RecapButton dirName="project" fileName="calendar.jsonl" />)
  await user.click(screen.getByRole("button", { name: "Catch me up" }))
  expect(jsonFetch).not.toHaveBeenCalled()
  const choose = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
  choose("past hour")
  choose("past 15 minutes")
  const finish = async (minutes: number, text: string) => act(async () => pending.get(minutes)!(Response.json({ text })))
  await finish(15, "Calendar export works.\n\nInvites still need a check.")
  await finish(60, "Hour summary.")
  expect(screen.getByText("Invites still need a check.").tagName).toBe("P")
  expect(screen.queryByText("Hour summary.")).toBeNull()
  choose("past hour")
  expect(screen.getByText("Hour summary.")).toBeInTheDocument()
  expect(jsonFetch).toHaveBeenCalledTimes(2)
})

it("shows a live input request independently of a cached recap", async () => {
  vi.mocked(jsonFetch).mockReset().mockResolvedValue(Response.json({ text: "The test passed." }))
  const props = { dirName: "project", fileName: "calendar.jsonl" }
  const user = userEvent.setup()
  const { rerender } = render(<RecapButton {...props} />)
  await user.click(screen.getByRole("button", { name: "Catch me up" }))
  await user.click(screen.getByRole("button", { name: "past hour" }))
  expect(await screen.findByText("The test passed.")).toBeVisible()
  expect(screen.queryByText("This chat is waiting for your input.")).toBeNull()

  rerender(<RecapButton {...props} waitingForYou />)
  expect(screen.getByText("This chat is waiting for your input.")).toBeVisible()
  rerender(<RecapButton {...props} />)
  expect(screen.queryByText("This chat is waiting for your input.")).toBeNull()
  expect(jsonFetch).toHaveBeenCalledTimes(1)
})
