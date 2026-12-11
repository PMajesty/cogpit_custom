import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ListedBoard } from "../../../../shared/contracts/board"

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), board: null as ListedBoard | null }))
vi.mock("@/lib/auth", () => ({ authFetch: mocks.fetch }))
vi.mock("@/hooks/useSessionNamer", () => ({ useSessionNamer: () => (id: string) => (id === "lead" ? "Wave 3 coordinator" : undefined) }))

import { __resetSessionBoardsForTest } from "@/hooks/useSessionBoards"
import { BoardLine } from "../BoardLine"

beforeEach(() => {
  localStorage.clear()
  __resetSessionBoardsForTest()
  mocks.fetch.mockReset().mockImplementation(async () => ({ ok: true, json: async () => ({ boards: mocks.board ? [mocks.board] : [] }) }))
})
afterEach(cleanup)

describe("BoardLine", () => {
  it("says where the work stands in a line and opens to its sections", async () => {
    mocks.board = {
      sessionId: "lead",
      rootId: "lead",
      title: "Wave 3",
      progress: { done: 35, total: 99 },
      sections: [
        { title: "Now", items: ["storefront PR shipping", "inventory rebasing"] },
        { title: "Needs you", tone: "warning", items: ["sentry-cli login"] },
        { title: "Later", items: [] },
      ],
      updatedAt: Date.now() - 120_000,
    }
    render(<BoardLine boardSessionId="lead" />)

    const trigger = await screen.findByRole("button", { name: /Wave 3.*1 needs you/ })
    expect(mocks.fetch).toHaveBeenCalledWith("/api/session-boards")
    expect(screen.queryByText("sentry-cli login")).not.toBeInTheDocument()
    fireEvent.click(trigger)
    expect(await screen.findByText(/Updated 2m ago/)).toHaveTextContent("35/99 done")
    expect(screen.getAllByRole("heading").map(heading => heading.textContent)).toEqual(["Needs you", "Now"])
    expect(screen.getByRole("region", { name: "Needs you" })).toHaveTextContent("sentry-cli login")
    expect(screen.getByRole("region", { name: "Now" })).toHaveTextContent("inventory rebasing")
  })

  it("opens current details on demand even for previously expanded boards", async () => {
    const updatedAt = Date.now() - 10 * 86_400_000
    mocks.board = { sessionId: "lead", rootId: "lead", sections: [
      { title: "Now", items: ["Project: visit https://example.com"] },
      { title: "Now", items: ["second item"] },
    ], updatedAt }
    localStorage.setItem("board-line-open", JSON.stringify({ lead: { index: 0, title: "Now" } }))
    render(<BoardLine boardSessionId="lead" />)
    const trigger = await screen.findByRole("button", { name: "Agent summary" })
    expect(screen.queryByText("second item")).not.toBeInTheDocument()
    fireEvent.click(trigger)
    expect(await screen.findByText("Project")).toHaveClass("font-medium")
    expect(screen.getByRole("link")).toHaveAttribute("href", "https://example.com")
    expect(screen.getAllByRole("region", { name: "Now" })).toHaveLength(2)
    expect(screen.getByText(/Updated on/)).toHaveTextContent(new Date(updatedAt).toLocaleDateString())
  })

  it("renders nothing while the session keeps no board", async () => {
    mocks.board = null
    const { container } = render(<BoardLine boardSessionId="solo" />)
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalled())
    expect(container).toBeEmptyDOMElement()
  })
})
