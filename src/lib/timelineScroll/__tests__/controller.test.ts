import { describe, expect, it, vi } from "vitest"
import { TimelineScrollController, type TimelineRowsInput } from "../controller"

const input = (onLoadMore: () => void): TimelineRowsInput => ({
  keys: [],
  sessionKey: "a",
  sessionChangeKey: 1,
  expandAll: false,
  hasMore: true,
  isLoadingOlder: false,
  onLoadMore,
})

describe("TimelineScrollController paging", () => {
  it("never pages the previous session once its list has unmounted", () => {
    const controller = new TimelineScrollController()
    const scroller = document.createElement("div")
    Object.defineProperty(scroller, "clientHeight", { value: 600 })
    const onLoadMore = vi.fn()
    controller.setList(document.createElement("div"))
    controller.commit(input(onLoadMore))
    controller.setScroller(scroller)
    expect(onLoadMore).toHaveBeenCalled()
    onLoadMore.mockClear()

    // A session with no turns shows no list, so the last commit's input is stale.
    controller.setList(null)
    controller.setScroller(null)
    controller.setScroller(scroller)
    expect(onLoadMore).not.toHaveBeenCalled()
  })
})

describe("TimelineScrollController and a hidden pane", () => {
  function mounted() {
    const controller = new TimelineScrollController()
    const scroller = document.createElement("div")
    Object.defineProperty(scroller, "clientHeight", { value: 600 })
    const list = document.createElement("div")
    scroller.append(list)
    document.body.append(scroller)
    controller.setList(list)
    controller.commit({ ...input(vi.fn()), keys: ["a", "b"], hasMore: false })
    controller.setScroller(scroller)
    return { controller, scroller, list }
  }

  it("scrolls both directions with Control in pixels, lines and pages, leaving ordinary wheel input to the browser", () => {
    const { controller, scroller } = mounted()
    scroller.style.lineHeight = "20px"
    scroller.scrollTop = 100
    const wheel = (deltaY: number, deltaMode: number, ctrlKey: boolean) => {
      const event = new WheelEvent("wheel", { ctrlKey, deltaY, deltaMode, cancelable: true })
      scroller.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(wheel(-40, 0, true)).toBe(true)
    expect(scroller.scrollTop).toBe(60)
    expect(wheel(3, 1, true)).toBe(true)
    expect(scroller.scrollTop).toBe(120)
    expect(wheel(1, 2, true)).toBe(true)
    expect(scroller.scrollTop).toBe(720)
    expect(wheel(-20, 0, false)).toBe(false)
    expect(scroller.scrollTop).toBe(720)
    controller.setScroller(null)
    expect(wheel(-20, 0, true)).toBe(false)
    scroller.remove()
  })

  it("never gives the next session the previous viewport, even if its row keys repeat", () => {
    const { controller, scroller } = mounted()
    expect(controller.planFor(1).segments.length).toBeGreaterThan(0)
    expect(controller.planFor(2).segments).toEqual([])
    controller.commit({ ...input(vi.fn()), keys: ["a", "b"], sessionKey: "other", sessionChangeKey: 2, hasMore: false })
    expect(controller.planFor(2).segments.length).toBeGreaterThan(0)
    expect(controller.planFor(1).segments).toEqual([])
    controller.setScroller(null)
    scroller.remove()
  })

  it("keeps its rows when its list is hidden, not removed (a machine's pane in the background)", async () => {
    const { controller, scroller } = mounted()
    const plan = controller.getPlan()
    expect(plan.segments.length).toBeGreaterThan(0)

    // A hidden Activity detaches the refs and leaves the list in the document.
    controller.setList(null)
    controller.setScroller(null)
    await Promise.resolve()
    expect(controller.getPlan()).toBe(plan)
    scroller.remove()
  })

  it("lets its rows go when the commit that detached the list removes it", async () => {
    const { controller, scroller } = mounted()
    controller.setList(null)
    scroller.remove()
    await Promise.resolve()
    expect(controller.getPlan().segments).toEqual([])
  })
})
