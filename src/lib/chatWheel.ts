/** Keep the pointer over the chat while a Control-key dictation shortcut is held. */
export function scrollChatWithControl(viewport: HTMLElement, event: WheelEvent): void {
  if (!event.ctrlKey || !event.cancelable || event.defaultPrevented) return
  event.preventDefault()
  const unit = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? viewport.clientHeight
    : event.deltaMode === WheelEvent.DOM_DELTA_LINE ? parseFloat(getComputedStyle(viewport).lineHeight) || 16
    : 1
  viewport.scrollTop += event.deltaY * unit
}

/** React ref for a chat list or crew transcript using the shared ScrollArea. */
export function bindChatScrollArea(root: HTMLDivElement | null) {
  const viewport = root?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')
  if (!viewport) return
  const onWheel = (event: WheelEvent) => scrollChatWithControl(viewport, event)
  viewport.addEventListener("wheel", onWheel, { passive: false })
  return () => viewport.removeEventListener("wheel", onWheel)
}
