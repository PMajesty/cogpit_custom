import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { AssistantText } from "@/components/timeline/AssistantText"
import { ModelHandoffChanges } from "@/contexts/ModelHandoffContext"

const mocks = vi.hoisted(() => ({ copyToClipboard: vi.fn() }))
vi.mock("@/lib/utils", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/utils")>(),
  copyToClipboard: mocks.copyToClipboard,
}))

describe("AssistantText", () => {
  beforeEach(() => mocks.copyToClipboard.mockResolvedValue(true))

  it("labels responses using their model at that moment within a mixed-model turn", () => {
    const changes = [{ turnId: "turn-1", at: "2026-12-02T13:39:33Z", model: "gpt-6.1-sol" }]
    const view = (at: string, turnId = "turn-1@2026-12-02T13:39:12Z") => (
      <ModelHandoffChanges.Provider value={changes}>
        <AssistantText text="Reply" model="gpt-6.2-sol" turnId={turnId} timestamp={at} showMeta />
      </ModelHandoffChanges.Provider>
    )
    const { rerender } = render(view("2026-12-02T13:39:32Z"))
    expect(screen.getByText(/GPT-6.2 Sol/)).toBeInTheDocument()
    rerender(view("2026-12-02T13:39:43Z"))
    expect(screen.getByText(/GPT-6.1 Sol/)).toBeInTheDocument()
    expect(screen.queryByText(/GPT-6.2 Sol/)).not.toBeInTheDocument()
    rerender(view("2026-12-02T13:39:43Z", "other-turn@later"))
    expect(screen.getByText(/GPT-6.2 Sol/)).toBeInTheDocument()
  })

  it("copies the raw assistant response and shows feedback", async () => {
    const user = userEvent.setup()
    render(<AssistantText text="**Useful** response" model={null} />)

    await user.click(screen.getByRole("button", { name: "Copy response" }))

    expect(mocks.copyToClipboard).toHaveBeenCalledWith("**Useful** response")
    expect(await screen.findByRole("button", { name: "Response copied" })).toBeInTheDocument()
  })

  it("shows the model and reasoning effort under the turn's answer", () => {
    const { container } = render(<AssistantText text="hi" model="claude-opus-5" effort="xhigh" showMeta />)

    const meta = container.querySelector("[data-reply-meta]")
    expect(meta).toHaveTextContent("Opus 5 · xhigh")
    expect(screen.getByTitle("Reasoning effort: xhigh")).toBeInTheDocument()
  })

  it("draws the model line and the reply's actions over the space under the reply, only when it is pointed at", () => {
    const { container } = render(<AssistantText text="hi" model="claude-opus-5" effort="xhigh" showMeta />)

    const meta = container.querySelector("[data-reply-meta]")
    expect(meta).toHaveClass(
      "pointer-fine:absolute", "pointer-fine:top-full", "pointer-fine:opacity-0", "pointer-fine:group-hover/text:opacity-100", "pointer-fine:focus-within:opacity-100",
    )
    // A touch screen, at any width, has no hover to reveal them, so they keep a line of their own.
    expect(meta).toHaveClass("min-h-7")
    // Hidden, it lets clicks through to whatever it overlaps; pointed at or focused, it takes them.
    expect(meta).toHaveClass("pointer-fine:pointer-events-none", "pointer-fine:group-hover/text:pointer-events-auto", "pointer-fine:focus-within:pointer-events-auto")
    for (const hidden of ["opacity-0", "absolute", "sm:opacity-0", "sm:absolute"]) expect(meta).not.toHaveClass(hidden)
  })

  it("omits the effort label when the turn recorded none", () => {
    render(<AssistantText text="hi" model="claude-opus-5" showMeta />)

    expect(screen.getByText("Opus 5")).toBeInTheDocument()
    expect(screen.queryByText(/xhigh/)).not.toBeInTheDocument()
  })

  it("shows effort even when the model is unknown", () => {
    render(<AssistantText text="hi" model={null} effort="max" showMeta />)

    expect(screen.getByText("max")).toBeInTheDocument()
  })

  it("never presents the CLI's own <synthetic> messages as a model", () => {
    const { container } = render(<AssistantText text="API Error" model="<synthetic>" showMeta />)

    expect(container.querySelector("[data-reply-meta]")).not.toHaveTextContent("synthetic")
    expect(screen.getByRole("button", { name: "Copy response" })).toBeInTheDocument()
  })

  it("keeps text between steps free of meta, offering only copy and quote", () => {
    const { container } = render(<AssistantText text="hi" model="claude-opus-5" effort="xhigh" onQuote={vi.fn()} />)

    expect(container.querySelector("[data-reply-meta]")).toBeNull()
    expect(screen.queryByText(/Opus 5/)).not.toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Copy response" })).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /Quote in reply/ })).toBeInTheDocument()
  })

  it("hides the meta and actions in compact mode", () => {
    const { container } = render(<AssistantText text="hi" model="claude-opus-5" effort="xhigh" showMeta compact />)

    expect(container.querySelector("[data-reply-meta]")).toBeNull()
    expect(screen.queryByText(/xhigh/)).not.toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Copy response" })).toBeNull()
  })
})

describe("AssistantText quoting", () => {
  it("quotes the selected part of the reply, or the whole reply without a selection", async () => {
    const user = userEvent.setup()
    const onQuote = vi.fn()
    render(<AssistantText text="First sentence. Second sentence." model={null} onQuote={onQuote} />)
    await user.click(screen.getByRole("button", { name: /Quote in reply/ }))
    expect(onQuote).toHaveBeenLastCalledWith("First sentence. Second sentence.")
    const paragraph = screen.getByText("First sentence. Second sentence.")
    const range = document.createRange()
    range.setStart(paragraph.firstChild!, 0)
    range.setEnd(paragraph.firstChild!, "First sentence.".length)
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    screen.getByRole("button", { name: /Quote in reply/ }).click()
    expect(onQuote).toHaveBeenLastCalledWith("First sentence.")
  })

  it("offers no quote action without a composer to quote into", () => {
    render(<AssistantText text="hi" model={null} />)
    expect(screen.queryByRole("button", { name: /Quote in reply/ })).toBeNull()
  })
})
