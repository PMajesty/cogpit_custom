import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { SpeedPicker } from "../settings/SpeedPicker"

afterEach(cleanup)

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
