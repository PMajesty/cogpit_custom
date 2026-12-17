import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { SpeedPicker } from "../settings/SpeedPicker"

afterEach(cleanup)

it("picks a separate speed for new subagents without changing the parent", () => {
  const parent = vi.fn()
  const child = vi.fn()
  render(<SpeedPicker value="priority" options={[{ value: "priority", label: "Fast" }, { value: "ultrafast", label: "UltraFast" }]}
    onChange={parent} onSubagentTierChange={child} isNewSession />)
  for (const [label, tier] of [["UltraFast", "ultrafast"], ["Fast", "priority"], ["Standard", "default"]]) {
    fireEvent.click(screen.getByRole("button", { name: "Response speed: Fast" }))
    const group = within(screen.getByRole("radiogroup", { name: "Subagent speed" }))
    fireEvent.click(group.getByRole("radio", { name: label }))
    expect(child).toHaveBeenLastCalledWith(tier)
  }
  expect(parent).not.toHaveBeenCalled()
})

it("offers a standalone subagent default on the home composer", () => {
  const change = vi.fn()
  render(<SpeedPicker value="" options={[{ value: "priority", label: "Fast" }]} subagentTier="priority"
    onSubagentTierChange={change} isNewSession />)
  fireEvent.click(screen.getByRole("button", { name: "Subagent speed: Fast" }))
  expect(screen.queryByRole("radiogroup", { name: "Response speed" })).toBeNull()
  expect(screen.getByRole("radio", { name: "Fast" }).getAttribute("aria-checked")).toBe("true")
  fireEvent.click(screen.getByRole("radio", { name: "Inherit" }))
  expect(change).toHaveBeenCalledWith("")
})

it("exposes the catalog's exact speed choices from the composer", () => {
  const onChange = vi.fn()
  render(<SpeedPicker value="priority" options={[{ value: "priority", label: "Fast" }, { value: "ultrafast", label: "Ultrafast" }]} onChange={onChange} isNewSession={false} />)
  fireEvent.click(screen.getByRole("button", { name: "Response speed: Fast" }))
  fireEvent.click(screen.getByRole("radio", { name: "Ultrafast" }))
  expect(onChange).toHaveBeenLastCalledWith("ultrafast")
  fireEvent.click(screen.getByRole("button", { name: "Response speed: Fast" }))
  fireEvent.click(screen.getByRole("radio", { name: /Standard/ }))
  expect(onChange).toHaveBeenLastCalledWith("")
})
