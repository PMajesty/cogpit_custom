import { useCallback, useLayoutEffect, useRef, useState } from "react"
import { authFetch } from "@/lib/auth"
import { sessionCache } from "@/lib/sessionCache"
import { joinLinePage, type SessionAddress } from "@/lib/sessionLoader"
import { prependTurns } from "@/lib/timelinePaging"
import type { HistoryBytes } from "@/lib/timelineScroll/controller"
import { RESULT_PROJECTION } from "../../shared/contracts/toolResults"
import { agentKindForDirName, formatFor } from "../../shared/session/agents"
import { linesBeforeFirstTurn } from "../../shared/session/pageCuts"
import type { Turn } from "../../shared/session/types"
import type { SessionView } from "../../shared/session/sessionDigest"

interface BeforeResponse {
  headerLines: string[]
  lines?: string[]
  tailLines?: string[]
  end?: number
  totalSize?: number
  previousAddress?: SessionAddress
  byteOffset: number
  hasMore: boolean
  /** Set by servers that honour `unit=turns`: the page holds whole turns. */
  unit?: "turns"
  /** A turn too large for one page: this page starts partway into it. */
  cutTurn?: boolean
}

interface UseSessionPagingOpts {
  dirName: string | null
  fileName: string | null
  /** Bumped by the reducer on every session (re)load; resyncs paging state from the cache. */
  sessionChangeKey: number
  workerParse: (text: string) => Promise<SessionView>
  /** Receives every turn loaded above the live window, oldest first. */
  onOlderTurns: (olderTurns: Turn[]) => void
}

/** Number of complete records requested per older page (the server guarantees a minimum). */
const PAGE_COUNT = 30

const NO_HISTORY: HistoryBytes = { remaining: 0, loaded: 0 }

/** After a page fails, paging waits this long before trying again, doubling per failure up to the cap. */
const RETRY_MS = 1_000
const MAX_RETRY_MS = 30_000

/** Transcript bytes before the paging cursor, and between it and the live end. */
function historyBytesOf(entry: ReturnType<typeof sessionCache.get>): HistoryBytes {
  if (!entry?.hasMore) return NO_HISTORY
  if (entry.historyAddress) return { remaining: entry.historyStartsAtTail ? 1 : entry.nextByteOffset, loaded: 0 }
  return { remaining: entry.nextByteOffset, loaded: Math.max(0, (entry.source.watchOffset ?? 0) - entry.nextByteOffset) }
}

/**
 * Pages older session content in via `?before=<byteOffset>&count=N&unit=turns`.
 * Servers that predate `unit=turns` ignore it and answer with line pages.
 *
 * `hasMore`/`isLoadingOlder` are real React state (reactive), while the byte
 * cursor and the pages it has already consumed live together in the shared
 * `sessionCache` entry — so prefetch, search hydration, and re-opens all agree
 * on both where paging left off and what it found there. When to page is the
 * timeline scroll engine's decision; this hook only fetches.
 */
export function useSessionPaging({
  dirName,
  fileName,
  sessionChangeKey,
  workerParse,
  onOlderTurns,
}: UseSessionPagingOpts) {
  const [readyIdentity, setReadyIdentity] = useState("")
  const [hasMore, setHasMore] = useState(false)
  const [isLoadingOlder, setIsLoadingOlder] = useState(false)
  const [historyBytes, setHistoryBytes] = useState<HistoryBytes>(NO_HISTORY)
  // Identity of the session the state above belongs to; guards against a
  // mid-flight session switch prepending turns into the wrong session.
  const identityRef = useRef("")
  const flightRef = useRef<symbol | null>(null)
  // Whether the paging cursor sits between two whole turns. Unknown at first:
  // the tail (or an older server) may have cut a turn there.
  const cursorOnTurnRef = useRef(false)
  // A failed page (offline, an expired token, a dropped device) holds paging
  // off until `at`; without it every commit would ask for the page again.
  const retryRef = useRef<{ at: number; delay: number } | null>(null)

  const identity = `${dirName ?? ""}::${fileName ?? ""}::${sessionChangeKey}`

  useLayoutEffect(() => {
    identityRef.current = identity
    flightRef.current = null
    cursorOnTurnRef.current = false
    retryRef.current = null
    setIsLoadingOlder(false)
    const cached = dirName && fileName ? sessionCache.get(dirName, fileName) : undefined
    setHasMore(cached?.hasMore ?? false)
    setHistoryBytes(historyBytesOf(cached))
    // Re-attach history paged in before this session was last closed. The
    // cached byte cursor already sits past those pages, so without this they
    // would be an unreachable gap in the transcript.
    if (cached && cached.olderTurns.length > 0) onOlderTurns(cached.olderTurns)
    setReadyIdentity(identity)
  }, [identity, dirName, fileName, sessionChangeKey, onOlderTurns])

  const loadMore = useCallback(async (): Promise<number> => {
    if (!dirName || !fileName || flightRef.current || identityRef.current !== `${dirName}::${fileName}::${sessionChangeKey}`) return 0
    if (retryRef.current && Date.now() < retryRef.current.at) return 0
    const key = `${dirName}::${fileName}::${sessionChangeKey}`
    const cached = sessionCache.get(dirName, fileName)
    if (!cached?.hasMore) {
      if (identityRef.current === key) {
        setHasMore(false)
        // A page that landed while another session was shown reached the
        // cache but not the screen; with nothing left to fetch, this is the
        // only chance to show it.
        if (cached && cached.olderTurns.length > 0) onOlderTurns(cached.olderTurns)
      }
      return 0
    }

    const failed = () => {
      if (identityRef.current !== key) return
      const delay = retryRef.current ? Math.min(retryRef.current.delay * 2, MAX_RETRY_MS) : RETRY_MS
      retryRef.current = { at: Date.now() + delay, delay }
    }
    const flight = Symbol("paging-flight")
    flightRef.current = flight
    if (identityRef.current === key) setIsLoadingOlder(true)
    try {
      const address = cached.historyAddress ?? { dirName, fileName }
      const startsAtTail = cached.historyStartsAtTail
      const page = startsAtTail ? `tail=${PAGE_COUNT}` : `before=${cached.nextByteOffset}&count=${PAGE_COUNT}`
      const res = await authFetch(
        `/api/sessions/${encodeURIComponent(address.dirName)}/${encodeURIComponent(address.fileName)}?${page}&unit=turns&projection=${RESULT_PROJECTION}&conversation=1`,
      )
      if (!res.ok) {
        failed()
        return 0
      }

      const data: BeforeResponse = await res.json()
      if (identityRef.current === key) retryRef.current = null
      const lines = data.lines ?? data.tailLines ?? []
      const hasMorePages = !!data.previousAddress || lines.length > 0 && data.hasMore
      const end = startsAtTail ? data.end ?? data.totalSize ?? data.byteOffset : cached.nextByteOffset
      const inheritedHistoryBytes = cached.historyAddress
        ? (cached.inheritedHistoryBytes ?? 0) + Math.max(0, end - data.byteOffset) : undefined
      const next = {
        hasMore: hasMorePages, nextByteOffset: data.byteOffset,
        ...(inheritedHistoryBytes !== undefined && { inheritedHistoryBytes }),
        ...(data.previousAddress || cached.historyAddress ? { historyAddress: data.previousAddress ?? address, historyStartsAtTail: !!data.previousAddress } : {}),
      }
      if (lines.length === 0) {
        if (identityRef.current === key) setHasMore(hasMorePages)
        sessionCache.update(dirName, fileName, cached.source.loadId, next)
        if (identityRef.current === key) setHistoryBytes(historyBytesOf(sessionCache.get(dirName, fileName)))
        return data.previousAddress ? 1 : 0
      }

      // A turn page's header holds only the lines before its first turn; an
      // older server's line page sends the file's first lines (see `joinLinePage`).
      const byTurns = data.unit === "turns"
      const pageLines = byTurns
        ? [...data.headerLines, ...lines]
        : joinLinePage(
          data.headerLines,
          linesBeforeFirstTurn(formatFor(agentKindForDirName(address.dirName)), data.headerLines),
          lines,
          data.hasMore,
        )
      const olderParsed = await workerParse(pageLines.join("\n"))

      // The byte cursor and the pages it consumed advance together: a cursor
      // that moves without them strands that history behind it forever.
      const history = startsAtTail ? [...olderParsed.turns, ...cached.olderTurns] :
        prependTurns(cached.olderTurns, olderParsed.turns, agentKindForDirName(address.dirName), { stitch: !cursorOnTurnRef.current })
      if (identityRef.current === key) cursorOnTurnRef.current = byTurns && !data.cutTurn
      sessionCache.update(dirName, fileName, cached.source.loadId, {
        ...next, olderTurns: history,
      })

      if (identityRef.current !== key) return 0
      setHistoryBytes(historyBytesOf(sessionCache.get(dirName, fileName)))
      onOlderTurns(history)
      setHasMore(hasMorePages)
      return olderParsed.turns.length
    } catch {
      failed()
      return 0
    } finally {
      if (flightRef.current === flight) {
        flightRef.current = null
        if (identityRef.current === key) setIsLoadingOlder(false)
      }
    }
  }, [dirName, fileName, sessionChangeKey, workerParse, onOlderTurns])

  return { loadMore, hasMore, isLoadingOlder, historyBytes, ready: readyIdentity === identity }
}
