import { afterEach, describe, expect, it, vi } from "vitest"
import { act, renderHook } from "@testing-library/react"
import { useStableChatPaint } from "../useStableChatPaint"

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })
describe("initial long-chat placement", () => {
  it("shows short chats immediately", () => {
    const scroller = { current: document.createElement("div") }
    expect(renderHook(() => useStableChatPaint("short", false, scroller)).result.current).toBe(true)
  })
  it("waits for layout to settle and remembers the settled chat", () => {
    vi.useFakeTimers()
    let resize: () => void = () => {}
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { resize = cb } observe() {} disconnect() {} })
    const scroller = { current: document.createElement("div") }
    scroller.current.innerHTML = '<div role="feed"></div>'
    const hook = renderHook(() => useStableChatPaint("cold-long", true, scroller))
    expect(hook.result.current).toBe(false)
    act(() => { vi.advanceTimersByTime(900); resize(); vi.advanceTimersByTime(300) })
    expect(hook.result.current).toBe(false)
    act(() => { vi.advanceTimersByTime(200) })
    expect(hook.result.current).toBe(true)
    hook.unmount()
    expect(renderHook(() => useStableChatPaint("cold-long", true, scroller)).result.current).toBe(true)
  })
  it("does not wait forever for a chat that keeps streaming", () => {
    vi.useFakeTimers()
    let resize: () => void = () => {}
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { resize = cb } observe() {} disconnect() {} })
    const scroller = { current: document.createElement("div") }
    const hook = renderHook(() => useStableChatPaint("streaming-long", true, scroller))
    act(() => { for (let i=0;i<40;i++) { resize(); vi.advanceTimersByTime(100) } })
    expect(hook.result.current).toBe(true)
  })
})
