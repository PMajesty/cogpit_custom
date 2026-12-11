import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { ThreadGoalProvider } from "@/components/goal/ThreadGoalProvider"
import { GoalSection, GoalTrigger } from "@/components/goal"
import { authFetch } from "@/lib/auth"

vi.mock("@/lib/auth", () => ({ authFetch: vi.fn() }))

const mockedFetch = vi.mocked(authFetch)

function renderGoalUi(threadId = "thread-1") {
  return render(
    <ThreadGoalProvider agentKind="codex" threadId={threadId}>
      <GoalSection />
      <GoalTrigger />
    </ThreadGoalProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("ThreadGoalProvider", () => {
  it("creates a long-running goal with an optional token budget", async () => {
    mockedFetch
      .mockResolvedValueOnce(new Response(JSON.stringify({ goal: null }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        goal: {
          threadId: "thread-1",
          objective: "Ship the native control plane",
          status: "active",
          tokenBudget: 40000,
          tokensUsed: 0,
          timeUsedSeconds: 0,
        },
      }), { status: 200 }))

    renderGoalUi()
    await screen.findByRole("button", { name: /Set goal/i })
    fireEvent.click(screen.getByRole("button", { name: /Set goal/i }))
    fireEvent.change(screen.getByLabelText("Goal objective"), {
      target: { value: "Ship the native control plane" },
    })
    fireEvent.change(screen.getByLabelText("Token budget"), { target: { value: "40000" } })
    fireEvent.click(screen.getByRole("button", { name: /Save goal/i }))

    await screen.findByText("Ship the native control plane")
    expect(mockedFetch).toHaveBeenLastCalledWith(
      "/api/codex/goals/thread-1",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          objective: "Ship the native control plane",
          status: "active",
          tokenBudget: 40000,
        }),
      }),
    )
  })

  it("retains a pasted objective and blocks submission until it fits the native limit", async () => {
    mockedFetch.mockResolvedValue(Response.json({ goal: null }))
    renderGoalUi()
    fireEvent.click(await screen.findByRole("button", { name: "Set goal" }))
    const field = screen.getByRole("textbox", { name: "Goal objective" }) as HTMLTextAreaElement
    const limit = "\u{1f680}".repeat(4_000)
    const tooLong = limit + "x"
    fireEvent.change(field, { target: { value: tooLong } })
    expect(field).toHaveValue(tooLong)
    expect(field).toHaveAttribute("aria-invalid", "true")
    expect(field).toHaveAccessibleDescription(/Shorten by 1/)
    const save = screen.getByRole("button", { name: "Save goal" })
    expect(save).toBeDisabled()
    fireEvent.submit(field.form!)
    expect(mockedFetch).toHaveBeenCalledTimes(1)
    fireEvent.change(field, { target: { value: limit } })
    expect(save).toBeEnabled()
    fireEvent.click(save)
    await waitFor(() => expect(mockedFetch).toHaveBeenLastCalledWith("/api/codex/goals/thread-1",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ objective: limit, status: "active", tokenBudget: null }) })))
  })

  it("costs no vertical space until a goal exists", async () => {
    mockedFetch.mockResolvedValue(new Response(JSON.stringify({ goal: null }), { status: 200 }))
    renderGoalUi()

    // Only the compact trigger renders — no goal row.
    await screen.findByRole("button", { name: /Set goal/i })
    expect(screen.queryByRole("region", { name: /Codex goal/i })).not.toBeInTheDocument()
  })

  it("keeps an optional budget field valid when the server rejects the goal", async () => {
    mockedFetch
      .mockResolvedValueOnce(Response.json({ goal: null }))
      .mockResolvedValueOnce(Response.json({ error: "Could not reach this account" }, { status: 503 }))
    renderGoalUi()
    fireEvent.click(await screen.findByRole("button", { name: "Set goal" }))
    const field = screen.getByLabelText("Goal objective")
    const budget = screen.getByLabelText("Token budget")
    fireEvent.change(field, { target: { value: "Keep my objective" } })
    fireEvent.change(budget, { target: { value: "1.5" } })
    fireEvent.click(screen.getByRole("button", { name: "Save goal" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("positive whole number")
    expect(budget).toHaveAttribute("aria-invalid", "true")
    expect(mockedFetch).toHaveBeenCalledTimes(1)
    fireEvent.change(budget, { target: { value: "" } })
    fireEvent.click(screen.getByRole("button", { name: "Save goal" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not reach this account")
    expect(field).toHaveValue("Keep my objective")
    expect(budget).toHaveAttribute("aria-invalid", "false")
  })

  it("does not let a stale read hide a newly saved goal, and reports a clear failure", async () => {
    let finishRead!: (value: Response) => void
    const goal = { threadId: "thread-1", objective: "Keep the latest goal", status: "active", tokenBudget: null, tokensUsed: 0, timeUsedSeconds: 0 }
    mockedFetch
      .mockImplementationOnce(() => new Promise(resolve => { finishRead = resolve }))
      .mockResolvedValueOnce(Response.json({ goal }))
      .mockResolvedValueOnce(Response.json({ error: "Could not clear this goal" }, { status: 502 }))
    renderGoalUi()
    fireEvent.click(await screen.findByRole("button", { name: "Set goal" }))
    fireEvent.change(screen.getByLabelText("Goal objective"), { target: { value: goal.objective } })
    fireEvent.click(screen.getByRole("button", { name: "Save goal" }))
    await screen.findByText(goal.objective)
    await act(async () => finishRead(Response.json({ goal: null })))
    fireEvent.click(screen.getByTitle("Show goal details"))
    expect(screen.getByLabelText("Full goal")).toHaveTextContent(goal.objective)
    fireEvent.click(screen.getByRole("button", { name: "Clear goal" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not clear this goal")
    expect(screen.getByText(goal.objective)).toBeInTheDocument()
  })

  it("hides itself when the installed runtime does not support goals", async () => {
    mockedFetch.mockResolvedValue(new Response("", { status: 501 }))
    const { container } = renderGoalUi()

    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })
})
