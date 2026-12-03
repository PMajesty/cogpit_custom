import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NearbySessionCard, createCardObserver } from "../NearbySessionCard"

const session = { dirName: "project", fileName: "chat.jsonl", sessionId: "chat", projectShortName: "project", lastModified: "", size: 0 }
const unobserve = vi.fn()
const disconnect = vi.fn()
const observe = vi.fn()
let intersect: (entries: { target: Element; isIntersecting: boolean }[]) => void

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: typeof intersect) { intersect = callback }
    observe = observe
    unobserve = unobserve
    disconnect = disconnect
  })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function setup() {
  const watch = createCardObserver()
  const onSelect = vi.fn()
  const menu = vi.fn()
  const row = (name: string, defer = true) => (
    <NearbySessionCard key={name} session={session} customName={name} defer={defer} observe={watch} onSelect={onSelect} renderCard={() => (
      <button data-live-session="" onContextMenu={(event) => menu(name, event.clientX, event.clientY)}>{name} controls</button>
    )} />
  )
  const view = render(<>{row("Alpha")}{row("Beta")}</>)
  return { onSelect, menu, view, row }
}

describe("compact rows outside the viewport", () => {
  it("observes both titles, upgrades just the visible row, and releases observations", () => {
    const { view } = setup()
    const buttons = screen.getAllByRole("button")
    expect(observe).toHaveBeenCalledTimes(2)
    const slots = buttons.map((button) => button.parentElement!)
    act(() => intersect([{ target: slots[0], isIntersecting: true }, { target: buttons[1].parentElement!, isIntersecting: false }]))
    expect(screen.getByText("Alpha controls")).toBeInTheDocument()
    expect(buttons[1]).toHaveTextContent("Beta")
    act(() => intersect([{ target: slots[0], isIntersecting: false }]))
    expect(screen.queryByText("Alpha controls")).not.toBeInTheDocument()
    view.unmount()
    expect(unobserve).toHaveBeenCalledWith(slots[1])
    expect(disconnect).toHaveBeenCalledOnce()
  })

  it("preserves keyboard focus and lets a synchronous navigation shortcut open the chat once", async () => {
    const { onSelect } = setup()
    const button = screen.getByRole("button", { name: /Beta/ })
    await act(async () => { button.focus(); button.click() })
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("project", "chat.jsonl")
    expect(screen.getByText("Beta controls")).toHaveFocus()
  })

  it("retains a pressed target across a visibility notification", () => {
    const { onSelect } = setup()
    const button = screen.getByRole("button", { name: /Alpha/ })
    fireEvent.pointerDown(button)
    act(() => intersect([{ target: button.parentElement!, isIntersecting: true }]))
    expect(button).toBeInTheDocument()
    fireEvent.pointerUp(button)
    fireEvent.click(button)
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("project", "chat.jsonl")
  })

  it("opens the first context menu at the original position and upgrades newly active rows", () => {
    const { menu, view, row } = setup()
    fireEvent.contextMenu(screen.getByRole("button", { name: /Beta/ }), { clientX: 44, clientY: 72 })
    expect(menu).toHaveBeenCalledExactlyOnceWith("Beta", 44, 72)
    view.rerender(<>{row("Alpha", false)}{row("Beta")}</>)
    expect(screen.getByText("Alpha controls")).toBeInTheDocument()
  })
})
