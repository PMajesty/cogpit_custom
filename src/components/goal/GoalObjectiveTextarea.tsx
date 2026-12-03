import { useId, type ComponentProps } from "react"
import { Textarea } from "@/components/ui/textarea"
import { cn } from "@/lib/utils"
import { GOAL_OBJECTIVE_LIMIT, goalObjectiveLength } from "../../../shared/session/goalObjective"
import { GOAL_TEXTAREA_CLASS } from "./styles"

type Props = Pick<ComponentProps<"textarea">, "id" | "onChange" | "placeholder" | "disabled"> & { value: string }

export function GoalObjectiveTextarea({ value, ...props }: Props) {
  const hintId = useId()
  const length = goalObjectiveLength(value)
  const excess = length - GOAL_OBJECTIVE_LIMIT
  return (
    <>
      <Textarea {...props} value={value} rows={2} autoFocus
        className={GOAL_TEXTAREA_CLASS} aria-describedby={hintId} aria-invalid={excess > 0 || undefined} />
      <p id={hintId} className={cn("mt-1 text-xs tabular-nums", excess > 0 ? "text-destructive" : "text-muted-foreground")}>
        {length.toLocaleString()} / {GOAL_OBJECTIVE_LIMIT.toLocaleString()} characters
        {excess > 0 && ` · Shorten by ${excess.toLocaleString()} to save the goal.`}
      </p>
    </>
  )
}
