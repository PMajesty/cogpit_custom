import { describe, expect, it, vi } from "vitest"
import { act, render, screen } from "@testing-library/react"
import { ConversationComposer } from "../ConversationComposer"


vi.mock("@/lib/auth", () => ({ authFetch: async () => ({ ok: true, json: async () => ({ instances: [], tasks: [] }) }) }))
vi.mock("@/lib/conversationState", () => {
  const state = { conversation: null, commands: [], freshness: "current" }
  return { EMPTY_CONVERSATION: state, conversationStateFor: () => ({ subscribe: () => () => {}, snapshot: () => state }) }
})


describe("conversation composer ownership", () => {
  it("shows a short compaction status only while working", async () => {
    const composer = (isCompacting: boolean) => <ConversationComposer sessionId={null} readOnly onOpen={vi.fn()} isCompacting={isCompacting}><textarea /></ConversationComposer>
    const { rerender } = render(composer(true))
    expect(screen.getByRole("status")).toHaveTextContent("Compacting context…")
    await act(async () => rerender(composer(false)))
    expect(screen.queryByRole("status")).toBeNull()
  })


  it("keeps a single composer when a conversation changes sessions", () => {
    const composer = (sessionId: string) => <ConversationComposer sessionId={sessionId} readOnly={false} onOpen={vi.fn()}>
      <textarea aria-label="Composer" />
    </ConversationComposer>
    const { rerender } = render(composer("source"))
    for (const sessionId of ["target", "another", "source"]) {
      rerender(composer(sessionId))
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
      expect(screen.getAllByRole("textbox", { name: "Composer" })).toHaveLength(1)
    }
  })
})
