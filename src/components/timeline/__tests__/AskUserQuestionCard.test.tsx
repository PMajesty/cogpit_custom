import { beforeEach, describe, expect, it, vi } from "vitest"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ToolCall } from "../../../../shared/session/types"

const mocks = vi.hoisted(() => ({
  submitUserQuestionAnswers: vi.fn<() => Promise<{ ok: boolean; gone: boolean; accepted?: boolean }>>(),
  owner: { watch: vi.fn(), subscribe: vi.fn(), snapshot: vi.fn() },
  sendMessage: vi.fn(),
}))
vi.mock("@/lib/conversationState", () => ({ conversationStateFor: () => mocks.owner }))
vi.mock("@/lib/askUserApi", () => ({ submitUserQuestionAnswers: mocks.submitUserQuestionAnswers }))
vi.mock("@/contexts/SessionContext", () => ({ useSessionChatContext: () => ({ chat: { sendMessage: mocks.sendMessage } }) }))

import { AskUserQuestionCard } from "../AskUserQuestionCard"

const QUESTIONS = [
  { question: "Pick a color?", header: "Color", options: [{ label: "Red", description: "Choose red" }, { label: "Blue", description: "Choose blue" }], multiSelect: false },
  { question: "Pick a size?", header: "Size", options: [{ label: "Small", description: "Choose small" }, { label: "Large", description: "Choose large" }], multiSelect: false },
]

function question(overrides: Partial<ToolCall> = {}): ToolCall {
  return { id: "toolu_1", name: "AskUserQuestion", input: { questions: QUESTIONS }, result: null, isError: false, timestamp: "", ...overrides }
}

beforeEach(() => {
  mocks.submitUserQuestionAnswers.mockReset().mockResolvedValue({ ok: true, gone: false })
  mocks.sendMessage.mockClear()
})

describe("AskUserQuestionCard", () => {
  it("sends a complete multiline answer on Enter and lets the input method finish composing", async () => {
    const user = userEvent.setup()
    const input = { questions: [{ question: "What next?" }] }
    render(<AskUserQuestionCard toolCall={question({ input })} expandToolPayloads={false} isAwaitingAnswer sessionId="s1" canAnswer />)
    const answer = screen.getByRole("textbox", { name: "Answer" })
    await user.click(answer)
    await user.keyboard("{Enter}First line{Shift>}{Enter}{/Shift}Second line")
    expect(answer).toHaveValue("First line\nSecond line")
    fireEvent.keyDown(answer, { key: "Enter", isComposing: true })
    expect(mocks.submitUserQuestionAnswers).not.toHaveBeenCalled()
    await user.keyboard("{Enter}")
    expect(mocks.submitUserQuestionAnswers).toHaveBeenCalledExactlyOnceWith(
      "s1", "toolu_1", { "What next?": "First line\nSecond line" }, undefined, expect.any(String),
    )
  })

  it("reads a skipped question as skipped, not as an answer", () => {
    render(<AskUserQuestionCard
      toolCall={question({
        result: "The user answered: \"Pick a color?\"=\"The user skipped this question.\", \"Pick a size?\"=\"The user skipped this question.\".",
        unansweredQuestions: { "Pick a color?": "skipped", "Pick a size?": "skipped" },
      })}
      expandToolPayloads={false}
      canAnswer={false}
    />)
    expect(screen.getAllByText("Skipped")).toHaveLength(3)
    expect(screen.queryByText("The user skipped this question.")).not.toBeInTheDocument()
    expect(screen.queryByText("Answered")).not.toBeInTheDocument()
  })

  it("shows a chat reply as the user's words, marked as given in chat", () => {
    render(<AskUserQuestionCard
      toolCall={question({
        result: "The user answered: \"Pick a color?\"=\"Red\", \"Pick a size?\"=\"make it teal\".",
        unansweredQuestions: { "Pick a size?": "replied_in_chat" },
      })}
      expandToolPayloads={false}
      canAnswer={false}
    />)
    expect(screen.getByText("Answered")).toBeInTheDocument()
    expect(screen.getByText("Replied in chat")).toBeInTheDocument()
    expect(screen.getByText("make it teal")).toBeInTheDocument()
  })

  it("skips the waiting question for an agent that takes a skip", async () => {
    const user = userEvent.setup()
    render(<AskUserQuestionCard toolCall={question()} expandToolPayloads={false} isAwaitingAnswer sessionId="s1" canAnswer canSkip />)
    await user.click(screen.getByRole("button", { name: "Skip" }))
    await waitFor(() => expect(mocks.submitUserQuestionAnswers).toHaveBeenCalledWith("s1", "toolu_1", [], "skipped", expect.any(String)))
    expect(mocks.sendMessage).not.toHaveBeenCalled()
  })

  it("confirms progress immediately and reuses the same receipt when an answer needs a retry", async () => {
    const user = userEvent.setup()
    let finish!: (value: { ok: boolean; gone: boolean }) => void
    mocks.submitUserQuestionAnswers.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    render(<AskUserQuestionCard toolCall={question({ asyncQuestion: true })} expandToolPayloads={false} isAwaitingAnswer sessionId="s1" canAnswer />)

    expect(screen.getByRole("button", { name: "Send answer" })).toBeDisabled()
    expect(screen.queryByRole("button", { name: "Raw details" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Blue" }))
    await user.click(screen.getByRole("button", { name: "Small" }))
    await user.click(screen.getByRole("button", { name: "Send answer" }))
    expect(screen.getByRole("button", { name: "Sending answer…" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "Blue" })).toBeDisabled()
    const first = mocks.submitUserQuestionAnswers.mock.calls[0]
    await act(async () => finish({ ok: false, gone: false }))
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn’t confirm the answer.")
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(mocks.submitUserQuestionAnswers.mock.calls[1]).toEqual(first)
    expect(await screen.findByText("Answer sent")).toBeVisible()
    expect(mocks.sendMessage).not.toHaveBeenCalled()
  })

  it("does not call an accepted answer sent until the agent acknowledges it", async () => {
    const user = userEvent.setup()
    const questionText = { question: "What should we do next?" }
    let publish!: () => void
    mocks.owner.watch.mockReturnValue(() => {})
    mocks.owner.subscribe.mockImplementation((listen: () => void) => { publish = listen; return () => {} })
    mocks.owner.snapshot.mockReturnValue({ commands: [] })
    mocks.submitUserQuestionAnswers.mockResolvedValueOnce({ ok: true, gone: false, accepted: true })
    render(<AskUserQuestionCard toolCall={question({ asyncQuestion: true, input: { questions: [questionText] } })} expandToolPayloads={false} isAwaitingAnswer sessionId="s1" canAnswer />)

    const answer = screen.getByRole("textbox", { name: "Answer" })
    await user.type(answer, "Use a saved example")
    await user.click(screen.getByRole("button", { name: "Send answer" }))
    expect(await screen.findByText("Answer accepted")).toBeVisible()
    expect(screen.queryByText("Answer sent")).toBeNull()

    const acceptedId = mocks.owner.watch.mock.lastCall![0]
    await act(async () => {
      mocks.owner.snapshot.mockReturnValue({ commands: [{ id: acceptedId, state: "failed" }] })
      publish()
    })
    expect(answer).toHaveValue("Use a saved example")
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("Answer sent")).toBeVisible()
    expect(mocks.submitUserQuestionAnswers.mock.calls[1]).toEqual(["s1", "toolu_1", { "What should we do next?": "Use a saved example" }, undefined, expect.not.stringMatching(acceptedId)])
  })

  it("sends a custom answer alongside a choice and preserves the custom draft", async () => {
    const user = userEvent.setup()
    render(<AskUserQuestionCard toolCall={question({ asyncQuestion: true })} expandToolPayloads={false} isAwaitingAnswer sessionId="s1" canAnswer />)

    await user.click(screen.getAllByRole("button", { name: "Write your own answer" })[0])
    await user.type(screen.getByRole("textbox"), "  Teal, please  ")
    await user.click(screen.getByRole("button", { name: "Use the choices" }))
    expect(screen.getByRole("button", { name: "Blue" })).toBeVisible()
    await user.click(screen.getAllByRole("button", { name: "Write your own answer" })[0])
    expect(screen.getByRole("textbox")).toHaveValue("  Teal, please  ")
    await user.click(screen.getByRole("button", { name: "Small" }))
    await user.click(screen.getByRole("button", { name: "Send answer" }))
    expect(mocks.submitUserQuestionAnswers).toHaveBeenCalledWith(
      "s1", "toolu_1", { "Pick a color?": "Teal, please", "Pick a size?": "Small" }, undefined, expect.any(String),
    )
  })

  it("removes an idle async form at its deadline and stays closed after remount", () => {
    vi.useFakeTimers()
    try {
      const call = question({ asyncQuestion: true, timestamp: new Date().toISOString() })
      const card = <AskUserQuestionCard toolCall={call} isAwaitingAnswer canAnswer canSkip sessionId="s1" expandToolPayloads={false} />
      const view = render(card)
      act(() => vi.advanceTimersByTime(599_999))
      expect(screen.getByRole("button", { name: "Skip" })).toBeVisible()
      act(() => vi.advanceTimersByTime(1))
      expect(screen.queryByRole("button", { name: "Skip" })).toBeNull()
      view.unmount()
      render(card)
      expect(screen.queryByText("Pick a color?")).toBeNull()
      expect(mocks.submitUserQuestionAnswers).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })

  it("offers no Skip for an agent that cannot take one", () => {
    render(<AskUserQuestionCard toolCall={question()} expandToolPayloads={false} isAwaitingAnswer sessionId="s1" canAnswer />)
    expect(screen.queryByRole("button", { name: "Skip" })).not.toBeInTheDocument()
  })
})
