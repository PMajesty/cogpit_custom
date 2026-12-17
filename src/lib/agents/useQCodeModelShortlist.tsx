import { useState } from "react"
import { Button } from "@/components/ui/button"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import { useLocalStorage } from "@/hooks/useLocalStorage"
import type { SettingOption } from "@/components/ChatInput/settings/types"

const LABELS: Record<string, string> = {
  "claude-fable-5-2": "Fable 5.2",
  "claude-opus-5-5": "Opus 5.5",
  "gemini-4-neon": "Gemini 4 Neon",
}
const INITIAL_MODELS = Object.keys(LABELS)

export function useQCodeModelShortlist(instanceId: string | undefined, options: readonly SettingOption[], selected: string) {
  const scope = useDeviceScopedKey("cogpit-qcode-models")
  const [pins, setPins] = useLocalStorage<Record<string, string[]>>("cogpit-qcode-model-shortlists", {})
  const [expandedKey, setExpandedKey] = useState("")
  if (!instanceId) return { options }
  const key = `${scope}:${instanceId}`
  const saved = pins[key] ?? INITIAL_MODELS
  const expanded = expandedKey === key
  const short = options.filter(option => saved.includes(option.value) || option.value === selected)
  const hidden = options.length - short.length
  const active = selected ? options.some(option => option.value === selected) : false
  const pinned = saved.includes(selected)
  return {
    options: (expanded ? options : short).map(option => Object.hasOwn(LABELS, option.value) ? { ...option, label: LABELS[option.value] } : option),
    controls: (hidden > 0 || active) && <div className="flex flex-wrap items-center gap-1 px-1 pt-1">
      {hidden > 0 && <Button type="button" variant="ghost" size="xs" aria-expanded={expanded} onClick={() => setExpandedKey(expanded ? "" : key)}>
        {expanded ? "Show shortlist" : `All models (+${hidden})`}
      </Button>}
      {active && (expanded || !pinned) && <Button type="button" variant="ghost" size="xs" onClick={() => setPins(previous => ({ ...previous, [key]: pinned ? saved.filter(model => model !== selected) : [...saved, selected] }))}>
        {pinned ? "Remove selected from shortlist" : "Keep selected in shortlist"}
      </Button>}
    </div>,
  }
}
