import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject, type SyntheticEvent } from "react"
import type { SlashSuggestion } from "../../shared/contracts/projectTools"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import { useCapability } from "@/hooks/useCapability"
import { fetchSkillMentions } from "@/lib/agents/skillMentions"

export function useSkillAutocomplete(
  enabled: boolean,
  cwd: string | null | undefined,
  instanceId: string,
  text: string,
  setText: (text: string) => void,
  field: RefObject<HTMLTextAreaElement | null>,
) {
  const canAccessHostFiles = useCapability("hostFiles")
  const scope = useDeviceScopedKey(JSON.stringify([cwd, instanceId]))
  const [caret, setCaret] = useState<number | null>(null)
  const [dismissed, setDismissed] = useState<string>()
  const [active, setActive] = useState<{ query: string; index: number }>()
  const [catalog, setCatalog] = useState<{ scope: string; entries: SlashSuggestion[]; failed?: boolean }>()
  const nextCaret = useRef<number | null>(null)
  const match = enabled && canAccessHostFiles && caret !== null
    ? /(?:^|[\s(])\$([a-z_-][a-z0-9_-]*|)$/i.exec(text.slice(0, caret))
    : null
  const filter = match?.[1] ?? ""
  const mention = match && caret !== null ? { start: caret - filter.length - 1, end: caret } : null
  const key = mention ? `${mention.start}:${filter}` : undefined
  const open = !!mention && key !== dismissed
  const current = catalog?.scope === scope ? catalog : undefined

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void fetchSkillMentions(cwd, instanceId, controller.signal)
      .then((entries) => {
        if (!controller.signal.aborted) setCatalog({ scope, entries })
      })
      .catch(() => {
        if (!controller.signal.aborted) setCatalog({ scope, entries: [], failed: true })
      })
    return () => controller.abort()
  }, [open, cwd, instanceId, scope])

  const needle = filter.toLowerCase()
  const entries = current?.entries
  const suggestions = open && entries ? entries
    .map((entry) => ({ entry, rank: entry.name.toLowerCase().indexOf(needle) }))
    .filter(({ rank }) => rank >= 0)
    .sort((a, b) => a.rank - b.rank)
    .map(({ entry }) => entry) : []
  const selectedIndex = active && active.query === key ? Math.min(active.index, Math.max(0, suggestions.length - 1)) : 0
  const onHover = (index: number) => { if (key !== undefined) setActive({ query: key, index }) }

  const trackCaret = (event: SyntheticEvent<HTMLTextAreaElement>) => {
    const { value, selectionStart, selectionEnd } = event.currentTarget
    setCaret(enabled && canAccessHostFiles && selectionStart === selectionEnd && value.includes("$") ? selectionStart : null)
  }
  const handleChange = (event: SyntheticEvent<HTMLTextAreaElement>) => {
    setDismissed(undefined)
    setActive(undefined)
    trackCaret(event)
  }
  const handleBlur = () => { setCaret(null); setDismissed(undefined); setActive(undefined) }

  useLayoutEffect(() => {
    if (nextCaret.current === null) return
    field.current?.setSelectionRange(nextCaret.current, nextCaret.current)
    nextCaret.current = null
  })

  function onSelect(skill: SlashSuggestion) {
    if (!mention) return
    const suffix = text.slice(mention.end).replace(/^[a-z0-9_-]*/i, "")
    const duplicate = entries?.some((entry) => entry.name === skill.name && entry.filePath !== skill.filePath)
    const reference = duplicate ? `[$${skill.name}](${skill.filePath})` : `$${skill.name}`
    const token = text.slice(0, mention.start) + reference
    const separator = !suffix || !/^\s/.test(suffix) ? " " : ""
    nextCaret.current = token.length + (separator || suffix[0] === " " ? 1 : 0)
    setCaret(null)
    setActive(undefined)
    setText(token + separator + suffix)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (!open || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return false
    if (event.key === "Escape") setDismissed(key)
    else {
      if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false
      if ((event.key === "ArrowDown" || event.key === "ArrowUp") && suggestions.length) {
        onHover((selectedIndex + (event.key === "ArrowDown" ? 1 : -1) + suggestions.length) % suggestions.length)
      } else if (event.key === "Tab" || event.key === "Enter") {
        const selected = suggestions[selectedIndex]
        if (selected) onSelect(selected)
        else if (current || event.key !== "Enter") return false
      } else return false
    }
    event.preventDefault()
    return true
  }

  return {
    open,
    handleKeyDown, handleChange, trackCaret, handleBlur,
    picker: { filter, suggestions, selectedIndex, onSelect, onHover, loading: !current, failed: current?.failed },
    listId: open ? "skill-suggestions" : undefined,
    activeId: open && suggestions[selectedIndex] ? `skill-suggestion-${selectedIndex}` : undefined,
  }
}
