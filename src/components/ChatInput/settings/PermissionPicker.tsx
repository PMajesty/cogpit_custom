import { useId, useState, type SVGProps } from "react"
import { Shield, ShieldAlert } from "lucide-react"
import { Popover, PopoverTrigger } from "@/components/ui/popover"
import { isFullAccessMode, type PermissionMode } from "@/lib/permissions"
import { cn } from "@/lib/utils"
import type { AgentKind } from "@/lib/agents"
import { isQCodeDesktop } from "@/lib/agents/models"
import { useSimpleMode } from "@/lib/simpleMode"
import { getPermissionModeOptions, type PermissionModeOption } from "./permissionOptions"
import { CHIP_LABEL, PickerChip, PickerList, PickerOption, PickerPanel, PickerSectionLabel, pickerSideFor } from "./PickerShell"

// Also used in the installed compact permission picker.
function HookBolt(props: SVGProps<SVGSVGElement>) {
  return <svg {...props} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M13.5 2 3 14h7.5L9 22l12-14h-8.5z" /></svg>
}

const qcodeLevels: PermissionModeOption[] = [
  { value:"default", label:"Спрашивать", description:"Для обычной работы. Можно менять файлы в папке чата. Доступ к браузеру и окнам требует подтверждения." },
  { value:"auto", label:"Авто для сайтов", description:"В отдельном браузере можно открывать и читать страницы без вопросов. Сайты видят запросы. Клики, вкладки с входом и окна Windows требуют подтверждения." },
  { value:"bypassPermissions", label:"Полный доступ", description:"Автоподтверждение всех действий. Ассистент сможет удалять файлы, управлять окнами и отправлять данные." },
  { value:"plan", label:"Чтение файлов", description:"Команды работают без записи в файлы. Подходит для изучения проекта." },
  { value:"neverAskFullAccess", label:"Без запросов", description:"Команды могут менять файлы вне папки. Если инструмент требует подтверждения, его вызов может быть заблокирован." },
]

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
  const simple = useSimpleMode()
  const qcode = isQCodeDesktop(agentKind)
  const options = qcode ? qcodeLevels.filter((option,i) => !simple || i < 3 || option.value === mode) : getPermissionModeOptions(agentKind, autoAvailable)
  const current = options.find((option) => option.value === mode) ?? options[0]
  const labelId = useId()
  const fullAccess = isFullAccessMode(current.value)
  const hook = current.chipLabel === "Auto-approve hook"
  const label = qcode ? `Доступ: ${current.label}` : `Permissions: ${current.label}`

  return (
    <Popover modal={false} open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<PickerChip aria-label={label} title={label} className={cn(simple && "h-8 rounded-lg border bg-background px-2 text-sm", fullAccess && "text-warning hover:text-warning")} />}>
        {hook ? <HookBolt data-icon="inline-start" /> : fullAccess ? <ShieldAlert data-icon="inline-start" /> : <Shield data-icon="inline-start" />}
        {!hook && <span className={current.chipLabel ? "truncate" : CHIP_LABEL}>{current.chipLabel ?? current.label}</span>}
      </PopoverTrigger>
      <PickerPanel side={simple ? "top" : pickerSideFor(isNewSession)} aria-label={qcode ? "Уровень доступа" : "Permissions"} className={qcode ? "w-96 max-w-[90vw] overflow-y-auto [&_span[title]]:whitespace-normal" : "w-80"}>
        <div className="p-1.5">
          <PickerSectionLabel id={labelId}>{qcode ? "Уровень доступа в чате" : "Permissions"}</PickerSectionLabel>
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
