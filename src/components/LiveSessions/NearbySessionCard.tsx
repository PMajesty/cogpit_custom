import { ChatStatusBadges } from "../ChatModeBadges"
import { useCallback, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react"
import { flushSync } from "react-dom"
import { sessionHeadline, isUntitledSession } from "./sessionListView"
import type { ActiveSessionInfo } from "./types"
import { cn } from "@/lib/utils"

/** One observer tracks the visible rows and a buffer on either side of the list viewport. */
export function createCardObserver() {
  const waiting = new Map<Element, (near: boolean) => void>()
  let observer: IntersectionObserver | undefined
  return (element: HTMLElement, show: (near: boolean) => void) => {
    observer ??= new IntersectionObserver((entries) => {
      for (const entry of entries) {
        waiting.get(entry.target)?.(entry.isIntersecting)
      }
    }, { root: element.closest('[data-slot="scroll-area-viewport"]'), rootMargin: "400px 0px" })
    waiting.set(element, show)
    observer.observe(element)
    return () => {
      observer?.unobserve(element)
      waiting.delete(element)
      if (!waiting.size) {
        observer?.disconnect()
        observer = undefined
      }
    }
  }
}

interface Props {
  defer: boolean
  observe: ReturnType<typeof createCardObserver>
  session: ActiveSessionInfo
  customName?: string
  onSelect: (dirName: string, fileName: string) => void
  renderCard: (session: ActiveSessionInfo) => ReactNode
}

/** Off-screen idle chats still have real navigation buttons for find, shortcuts and accessibility. */
export function NearbySessionCard({ defer, observe, session, customName, onSelect, renderCard }: Props) {
  const [near, setNear] = useState(false)
  const [interacted, setInteracted] = useState(false)
  const rich = !defer || near || interacted || typeof IntersectionObserver === "undefined"
  const slot = useRef<HTMLDivElement | null>(null)
  const restoreFocus = useRef(false)
  const press = useRef<AbortController | null>(null)
  const watch = useCallback((element: HTMLDivElement | null) => {
    slot.current = element
    if (!element || !defer || interacted || typeof IntersectionObserver === "undefined") return
    return observe(element, (visible) => { if (!press.current) setNear(visible) })
  }, [defer, interacted, observe])
  const rememberFocus = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return
    return () => {
      press.current?.abort()
      press.current = null
      restoreFocus.current = button === document.activeElement
    }
  }, [])

  useLayoutEffect(() => {
    if (rich && restoreFocus.current && document.activeElement === document.body) {
      slot.current?.querySelector<HTMLButtonElement>("[data-live-session]")?.focus({ preventScroll: true })
    }
    restoreFocus.current = false
  }, [rich])

  // Keep the original target through pointerup and click, including a release outside the row.
  function holdThroughClick(button: HTMLButtonElement) {
    press.current?.abort()
    const controller = new AbortController()
    press.current = controller
    const release = () => {
      controller.abort()
      setTimeout(() => {
        if (press.current !== controller) return
        press.current = null
        if (button.isConnected) setInteracted(true)
      }, 0)
    }
    const options = { capture: true, signal: controller.signal }
    window.addEventListener("pointerup", release, options)
    window.addEventListener("pointercancel", release, options)
    window.addEventListener("blur", release, options)
  }

  function showMenu(event: ReactMouseEvent<HTMLButtonElement>) {
    // A keyboard or touch context menu may arrive before the first visibility notification.
    event.preventDefault()
    event.stopPropagation()
    const original = event.nativeEvent
    flushSync(() => setInteracted(true))
    slot.current?.querySelector("[data-live-session]")?.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, cancelable: true, clientX: original.clientX, clientY: original.clientY,
      button: original.button, buttons: original.buttons, ctrlKey: original.ctrlKey, shiftKey: original.shiftKey,
      altKey: original.altKey, metaKey: original.metaKey,
    }))
  }

  // Scrolling can release an untouched card. A row holding focus or a portalled menu/dialog stays mounted.
  const keepControls = rich && !interacted ? () => setInteracted(true) : undefined
  return (
    <div ref={watch} onFocusCapture={keepControls} onPointerDownCapture={keepControls} onContextMenuCapture={keepControls}>
      {rich ? renderCard(session) : <button
        ref={rememberFocus}
        type="button"
        data-live-session=""
        data-session-search-item=""
        className="list-row-lazy flex min-h-8 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left outline-none [--list-row-size:2rem] hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => { onSelect(session.dirName, session.fileName); setInteracted(true) }}
        onFocus={() => queueMicrotask(() => { if (!press.current) setInteracted(true) })}
        onPointerDown={(event) => holdThroughClick(event.currentTarget)}
        onPointerEnter={(event) => { if (event.pointerType === "mouse" && event.buttons === 0) setNear(true) }}
        onContextMenu={showMenu}
      >
        <span className={cn("min-w-0 flex-1 line-clamp-2 wrap-anywhere text-sm leading-snug", isUntitledSession(session, customName) ? "text-muted-foreground" : "font-medium text-foreground")}>
          {sessionHeadline(session, customName)}
        </span>
        <ChatStatusBadges sessionId={session.sessionId} />
        <span className="inline-flex min-w-[50px] items-center justify-end gap-1 whitespace-nowrap text-[11px] text-muted-foreground before:size-1.5 before:rounded-full before:bg-muted-foreground/40">Idle</span>
      </button>}
    </div>
  )
}
