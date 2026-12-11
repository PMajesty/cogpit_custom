import { useId } from "react"
import { Flag } from "lucide-react"
import { Button } from "@/components/ui/button"
import { GoalObjectiveTextarea } from "./GoalObjectiveTextarea"

interface DraftProps {
  goal: string | null
  onChange: (value: string | null) => void
  disabled?: boolean
}

export function InitialGoalTrigger({ goal, onChange, disabled }: DraftProps) {
  const label = goal === null ? "Set goal" : "Remove goal"
  return (
    <Button type="button" variant="ghost" size="xs" data-composer-action="" title={label} aria-label={label} aria-expanded={goal !== null}
      disabled={disabled} onClick={() => onChange(goal === null ? "" : null)}>
      <Flag data-icon="inline-start" /><span>{label}</span>
    </Button>
  )
}

export function InitialGoalField({ goal, onChange, disabled }: DraftProps) {
  const id = useId()
  if (goal === null) return null
  return (
    <div className="mx-3 mb-2">
      <label htmlFor={id} className="text-xs font-medium">Long-running goal</label>
      <GoalObjectiveTextarea id={id} disabled={disabled}
        value={goal} onChange={event => onChange(event.target.value)}
        placeholder="What should this chat keep working toward?" />
    </div>
  )
}
