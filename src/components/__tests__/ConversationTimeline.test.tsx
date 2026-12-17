import { render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { ConversationTimeline } from "../ConversationTimeline"
import type { TimelineScrollController } from "@/lib/timelineScroll/controller"

const controls = vi.hoisted(() => ({ enabled: true, canRedo: true }))
vi.mock("@/contexts/AppContext", () => ({ useAppContext: () => ({ state: { searchQuery: "" } }) }))
vi.mock("@/contexts/SessionContext", () => ({
  useSessionContext: () => ({
    session: { sessionId: "restored", turns: [] }, sessionChangeKey: 1, isSubAgentView: false, undoRedo: controls,
  }),
}))
vi.mock("../timeline/SessionImageGallery", () => ({ SessionImageGalleryProvider: ({ children }: React.PropsWithChildren) => children }))
vi.mock("../timeline/TimelineList", () => ({ TimelineList: () => <div>Archive and redo</div> }))

it.each([
  [true, true, true],
  [true, false, false],
  [false, true, false],
])("keeps the archive accessible with zero turns when enabled=%s and canRedo=%s", (enabled, canRedo, visible) => {
  Object.assign(controls, { enabled, canRedo })
  render(<ConversationTimeline controller={{} as TimelineScrollController} />)
  expect(Boolean(screen.queryByText("Archive and redo"))).toBe(visible)
  expect(Boolean(screen.queryByText("No conversation yet"))).toBe(!visible)
})
