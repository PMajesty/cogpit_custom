import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it } from "vitest"
import { sessionModelFor } from "@/lib/agents/models"
import { useQCodeModelShortlist } from "@/lib/agents/useQCodeModelShortlist"

const catalog = ["", "claude-fable-5-2", "claude-opus-5-5", "gemini-4-neon", "new-model"].map(value => ({ value, label: value || "Default" }))
function Picker({ instance, selected = "" }: { instance?: string; selected?: string }) {
  const { options, controls } = useQCodeModelShortlist(instance, catalog, selected)
  return <><ul>{options.map(({ value, label }) => <li key={value}>{label}</li>)}</ul>{controls}</>
}

describe("QCode shortlist", () => {
  beforeEach(() => localStorage.clear())

  it("prefers the active connection's catalog to the CLI model family", () => {
    expect(sessionModelFor("codex", "gemini-4-neon", catalog)).toBe("gemini-4-neon")
    expect(sessionModelFor("codex", "claude-opus-5-5", catalog)).toBe("claude-opus-5-5")
    expect(sessionModelFor("codex", "claude-opus-5-5", [])).toBeUndefined()
    expect(sessionModelFor("codex", "gpt-5", [])).toBe("gpt-5")
  })

  it("folds only QCode models and keeps a pinned model on this profile", () => {
    const picker = render(<Picker instance="qcode-1" />)
    expect(screen.getAllByRole("listitem").map(row => row.textContent)).toEqual(["Default", "Fable 5.2", "Opus 5.5", "Gemini 4 Neon"])
    fireEvent.click(screen.getByRole("button", { name: /All models/ }))
    expect(screen.getByText("new-model")).toBeVisible()
    picker.rerender(<Picker instance="qcode-1" selected="new-model" />)
    fireEvent.click(screen.getByRole("button", { name: "Keep selected in shortlist" }))
    picker.unmount()
    const next = render(<Picker instance="qcode-1" />)
    expect(screen.getByText("new-model")).toBeVisible()
    next.rerender(<Picker instance="qcode-2" />)
    expect(screen.queryByText("new-model")).toBeNull()
    next.rerender(<Picker />)
    expect(screen.getByText("new-model")).toBeVisible()
    expect(screen.queryByRole("button", { name: /All models/ })).toBeNull()
  })
})
