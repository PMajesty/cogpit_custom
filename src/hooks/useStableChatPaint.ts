import { useLayoutEffect, useState, type RefObject } from "react"

const settledChats = new Set<string>()

/** Measure a cold, long transcript before showing the scroll engine's placement passes. */
export function useStableChatPaint(id: string | null, long: boolean, scroller: RefObject<HTMLElement | null>): boolean {
  const [readyFor, setReadyFor] = useState<string | null>(null)
  const ready = !id || !long || readyFor === id || settledChats.has(id)
  useLayoutEffect(() => {
    if (!id || ready) return
    const started = Date.now()
    let resized = started
    const observer = new ResizeObserver(() => { resized = Date.now() })
    const feed = scroller.current?.querySelector('[role="feed"]')
    if (feed) observer.observe(feed)
    const finish = () => {
      settledChats.add(id)
      if (settledChats.size > 5) settledChats.delete(settledChats.values().next().value!)
      setReadyFor(id)
    }
    const timer = setInterval(() => {
      const now = Date.now()
      if ((now - started >= 1000 && now - resized >= 450) || now - started >= 4000) finish()
    }, 50)
    return () => { observer.disconnect(); clearInterval(timer) }
  }, [id, ready, scroller])
  return ready
}
