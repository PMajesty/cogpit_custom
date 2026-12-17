import { fireEvent, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { ProviderSelection } from "../settings/ProviderSelection"
import { ContextWindowControl } from "../settings/ContextWindowControl"

describe("context window limit", () => {
  it("offers direct selection and restores the model default", () => {
    const onChange = vi.fn()
    const { rerender } = render(<ContextWindowControl value={270000} onChange={onChange} />)
    fireEvent.click(screen.getByRole("button", { name: "Context window: 270k" }))
    expect(screen.getByRole("radio", { name: "270k" })).toBeChecked()
    fireEvent.click(screen.getByRole("radio", { name: "1M" }))
    expect(onChange).toHaveBeenLastCalledWith(1000000)
    rerender(<ContextWindowControl value={1000000} onChange={onChange} />)
    fireEvent.click(screen.getByRole("button", { name: "Context window: 1M" }))
    fireEvent.click(screen.getByRole("radio", { name: /^Default/ }))
    expect(onChange).toHaveBeenLastCalledWith(null)
  })

  it.each([null, 200000, 272001])("preserves %s until a choice is made", (value) => {
    const onChange = vi.fn()
    render(<ContextWindowControl value={value} onChange={onChange} />)
    const label = value === null ? "Default" : value.toLocaleString("en-US")
    fireEvent.click(screen.getByRole("button", { name: `Context window: ${label}` }))
    expect(screen.getByRole("radio", { name: value === null ? /^Default/ : label })).toBeChecked()
    expect(onChange).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("radio", { name: "270k" }))
    expect(onChange).toHaveBeenCalledWith(270000)
  })

  it("shows the live model limit, avoids impossible choices and lets a stale override be cleared", () => {
    const onChange = vi.fn()
    render(<ProviderSelection.Provider value={{ limits: { window: 200000, maximum: 200000, autoCompact: 160000 } }}>
      <ContextWindowControl value={500000} onChange={onChange} />
    </ProviderSelection.Provider>)
    fireEvent.click(screen.getByRole("button", { name: "Context window: 500k" }))
    expect(screen.getByText("Auto-compaction at 160,000 tokens")).toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent("200,000")
    expect(screen.queryByRole("radio", { name: "1M" })).toBeNull()
    fireEvent.click(screen.getByRole("radio", { name: /^Default/ }))
    expect(onChange).toHaveBeenCalledWith(null)
  })

  it("opens from the keyboard without immediately changing the value", async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<ContextWindowControl value={270000} onChange={onChange} />)
    await user.tab()
    await user.keyboard("{Enter}")
    expect(screen.getByRole("dialog", { name: "Context window" })).toBeInTheDocument()
    expect(onChange).not.toHaveBeenCalled()
  })
})
