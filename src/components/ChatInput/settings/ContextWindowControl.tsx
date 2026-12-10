import { compactThread } from "@/lib/agents/compactThread"
import { Button } from "@/components/ui/button"
import { ProviderSelection } from "./ProviderSelection"
import { useContext, useState } from "react"
import { Layers } from "lucide-react"
import { formatTokenCount } from "@/lib/format"
import { Popover, PopoverTrigger } from "@/components/ui/popover"
import { PickerChip, PickerList, PickerOption, PickerPanel, PickerSectionLabel, pickerSideFor } from "./PickerShell"

interface ContextWindowControlProps {
  value: number | null
  onChange: (tokens: number | null) => void
  isNewSession?: boolean
}

const PRESET_TOKENS = [270000, 500000, 1000000]

function formatLimit(tokens: number): string {
  return PRESET_TOKENS.includes(tokens)
    ? formatTokenCount(tokens).replace(/\.0(?=[kM]$)/, "")
    : tokens.toLocaleString("en-US")
}

export function ContextWindowControl({ value, onChange, isNewSession = false }: ContextWindowControlProps) {
  const [open, setOpen] = useState(false)
  const { compactSessionId } = useContext(ProviderSelection)
  const [compacting, setCompacting] = useState(false)
  const [error, setError] = useState("")
  async function compact() {
    if (compacting || !compactSessionId) return
    setCompacting(true)
    setError("")
    try {
      await compactThread(compactSessionId)
      setOpen(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not compact context")
    } finally { setCompacting(false) }
  }
  const label = value === null ? "Default" : formatLimit(value)
  const options = value !== null && !PRESET_TOKENS.includes(value) ? [...PRESET_TOKENS, value] : PRESET_TOKENS

  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger render={<PickerChip data-composer-condense="" aria-label={`Context window: ${label}`} title={`Context window: ${label} (next turn)`} />}>
        <Layers />
        <span className="composer-setting-label"><span className="composer-context-prefix">Context · </span>{label}</span>
      </PopoverTrigger>
      <PickerPanel side={pickerSideFor(isNewSession)} align="end" className="w-72 p-1.5" aria-label="Context window">
        <PickerSectionLabel>Context window</PickerSectionLabel>
        <PickerList value={value === null ? "" : String(value)} onValueChange={(next) => { onChange(next ? Number(next) : null); setOpen(false) }} aria-label="Context window">
          <PickerOption value="" title="Default" description="Use the model's default context window" />
          {options.map(tokens => <PickerOption key={tokens} value={String(tokens)} title={formatLimit(tokens)} />)}
        </PickerList>
        <p className="px-2 py-1 text-xs text-muted-foreground">Applies next turn, within the model's supported limits. Larger windows can increase usage.</p>
        {compactSessionId && <div className="border-t px-1 pt-1.5">
          <Button type="button" variant="ghost" size="sm" onClick={compact} disabled={compacting}>
            {compacting ? "Starting…" : "Compact context now"}
          </Button>
          {error && <p role="alert" className="px-2 py-1 text-xs text-destructive">{error}</p>}
        </div>}
      </PickerPanel>
    </Popover>
  )
}
