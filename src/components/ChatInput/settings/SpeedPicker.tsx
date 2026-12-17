import { useState } from "react"
import { Zap } from "lucide-react"
import { Popover, PopoverTrigger } from "@/components/ui/popover"
import type { ServiceTierOption } from "@/lib/utils"
import { PickerChip, PickerList, PickerOption, PickerPanel, PickerSectionLabel, pickerSideFor } from "./PickerShell"

export function SpeedPicker({ value, options, onChange, subagentTier = "", onSubagentTierChange, isNewSession }: {
  value: string
  options: readonly ServiceTierOption[]
  onChange?: (value: string) => void
  subagentTier?: string
  onSubagentTierChange?: (value: string) => void
  isNewSession: boolean
}) {
  const [open, setOpen] = useState(false)
  const label = options.find(option => option.value === value)?.label ?? "Standard"
  const childLabel = subagentTier ? options.find(option => option.value === subagentTier)?.label ?? "Standard" : "Inherit"
  const title = onChange
    ? "Response speed: " + label + (subagentTier ? ", Subagents: " + childLabel : "")
    : "Subagent speed: " + childLabel
  const chip = onChange ? label + (subagentTier ? " · Agents " + childLabel : "") : "Agents · " + childLabel
  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger render={<PickerChip data-composer-condense="" aria-label={title} title={title} />}>
        <Zap className={value || (subagentTier && subagentTier !== "default") ? "fill-current" : undefined} />
        <span className="composer-setting-label">{chip}</span>
      </PopoverTrigger>
      <PickerPanel side={pickerSideFor(isNewSession)} align="end" className="w-72 overflow-y-auto p-1.5" aria-label={onChange ? "Response speed" : "Subagent speed"}>
        {onChange && <>
          <PickerSectionLabel>Response speed</PickerSectionLabel>
          <PickerList value={value} onValueChange={(next) => { onChange(next); setOpen(false) }} aria-label="Response speed">
            <PickerOption value="" title="Standard" description="Normal speed and usage" />
            {options.filter(option => option.value).map(option => (
              <PickerOption key={option.value} value={option.value} title={option.label} description={option.description} />
            ))}
          </PickerList>
        </>}
        {onSubagentTierChange && (
          <div className={onChange ? "mt-1 border-t pt-1" : undefined}>
            <PickerSectionLabel>Subagent speed</PickerSectionLabel>
            <PickerList value={subagentTier} onValueChange={next => { onSubagentTierChange(next); setOpen(false) }} aria-label="Subagent speed">
              <PickerOption value="" title="Inherit" />
              <PickerOption value="default" title="Standard" />
              {options.filter(option => option.value && option.value !== "default").map(option => (
                <PickerOption key={option.value} value={option.value} title={option.label} />
              ))}
            </PickerList>
            <p className="px-2 py-1 text-xs text-muted-foreground">
              {isNewSession ? "Saved for new chats with this model and account." : "Requested for new subagents from the next turn."} Faster tiers may increase usage.
            </p>
          </div>
        )}
      </PickerPanel>
    </Popover>
  )
}
