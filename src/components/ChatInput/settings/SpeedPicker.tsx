import { useState } from "react"
import { Zap } from "lucide-react"
import { Popover, PopoverTrigger } from "@/components/ui/popover"
import type { ServiceTierOption } from "@/lib/utils"
import { PickerChip, PickerList, PickerOption, PickerPanel, PickerSectionLabel, pickerSideFor } from "./PickerShell"

export function SpeedPicker({ value, options, onChange, isNewSession }: {
  value: string
  options: readonly ServiceTierOption[]
  onChange: (value: string) => void
  isNewSession: boolean
}) {
  const [open, setOpen] = useState(false)
  const label = options.find(option => option.value === value)?.label ?? "Standard"
  return (
    <Popover open={open} onOpenChange={setOpen} modal={false}>
      <PopoverTrigger render={<PickerChip data-composer-condense="" aria-label={`Response speed: ${label}`} title={`Response speed: ${label}`} />}>
        <Zap className={value ? "fill-current" : undefined} />
        <span className="composer-setting-label">{label}</span>
      </PopoverTrigger>
      <PickerPanel side={pickerSideFor(isNewSession)} align="end" className="w-72 p-1.5" aria-label="Response speed">
        <PickerSectionLabel>Response speed</PickerSectionLabel>
        <PickerList value={value} onValueChange={(next) => { onChange(next); setOpen(false) }} aria-label="Response speed">
          <PickerOption value="" title="Standard" description="Normal speed and usage" />
          {options.filter(option => option.value).map(option => (
            <PickerOption key={option.value} value={option.value} title={option.label} description={option.description} />
          ))}
        </PickerList>
      </PickerPanel>
    </Popover>
  )
}
