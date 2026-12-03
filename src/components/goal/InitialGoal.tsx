import { Flag } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"

interface DraftProps {
  goal: string | null
  onChange: (value: string | null) => void
  disabled?: boolean
}

export function InitialGoalTrigger({ goal, onChange, disabled }: DraftProps) {
  return (
    <Button type="button" variant="ghost" size="xs" aria-expanded={goal !== null}
      disabled={disabled} onClick={() => onChange(goal === null ? "" : null)}>
      <Flag data-icon="inline-start" />{goal === null ? "Set goal" : "Remove goal"}
    </Button>
  )
}

export function InitialGoalField({ goal, onChange, disabled }: DraftProps) {
  if (goal === null) return null
  return (
    <label className="mx-3 mb-2 block text-xs font-medium">
      Long-running goal
      <Textarea autoFocus maxLength={4000} rows={2} disabled={disabled}
        value={goal} onChange={event => onChange(event.target.value)}
        placeholder="What should this chat keep working toward?" />
    </label>
  )
}
