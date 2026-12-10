import { useId, useState, type SVGProps } from "react"
import { Shield, ShieldAlert } from "lucide-react"
import { Popover, PopoverTrigger } from "@/components/ui/popover"
import { isFullAccessMode, type PermissionMode } from "@/lib/permissions"
import { cn } from "@/lib/utils"
import type { AgentKind } from "@/lib/agents"
import { getPermissionModeOptions } from "./permissionOptions"
import { CHIP_LABEL, PickerChip, PickerList, PickerOption, PickerPanel, PickerSectionLabel, pickerSideFor } from "./PickerShell"

// Also used in the installed compact permission picker.
function HookBolt(props: SVGProps<SVGSVGElement>) {
  return <svg {...props} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.5 2 3 14h7.5L9 22l12-14h-8.5z" /></svg>
}

interface PermissionPickerProps {
  agentKind: AgentKind
  mode: PermissionMode
  onChange: (mode: PermissionMode) => void
  autoAvailable?: boolean
  isNewSession: boolean
}

export function PermissionPicker({
  agentKind,
  mode,
  onChange,
  autoAvailable = false,
  isNewSession,
}: PermissionPickerProps) {
  const [open, setOpen] = useState(false)
  const options = getPermissionModeOptions(agentKind, autoAvailable)
  const current = options.find((option) => option.value === mode) ?? options[0]
  const labelId = useId()
  const fullAccess = isFullAccessMode(current.value)
  const hook = current.chipLabel === "Auto-approve hook"

  return (
    <Popover modal={false} open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<PickerChip aria-label={`Permissions: ${current.label}`} title={`Permissions: ${current.label}`} className={cn(fullAccess && "text-warning hover:text-warning")} />}>
        {hook ? <HookBolt data-icon="inline-start" /> : fullAccess ? <ShieldAlert data-icon="inline-start" /> : <Shield data-icon="inline-start" />}
        {!hook && <span className={current.chipLabel ? "truncate" : CHIP_LABEL}>{current.chipLabel ?? current.label}</span>}
      </PopoverTrigger>
      <PickerPanel side={pickerSideFor(isNewSession)} aria-label="Permissions" className="w-80">
        <div className="p-1.5">
          <PickerSectionLabel id={labelId}>Permissions</PickerSectionLabel>
          <PickerList
            value={mode}
            onValueChange={(next) => {
              onChange(next)
              setOpen(false)
            }}
            aria-labelledby={labelId}
          >
            {options.map((option) => (
              <PickerOption
                key={option.value}
                value={option.value}
                title={option.label}
                description={option.description}
                icon={option.chipLabel === "Auto-approve hook" ? HookBolt : isFullAccessMode(option.value) ? ShieldAlert : undefined}
                warning={isFullAccessMode(option.value)}
              />
            ))}
          </PickerList>
        </div>
      </PickerPanel>
    </Popover>
  )
}
