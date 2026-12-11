import { Activity, Check, CircleAlert, CircleDashed, CircleX } from "lucide-react"
import { cn } from "@/lib/utils"
import type { CrewCellState } from "./crewView"

const states = {
  working: [Activity, "text-success"],
  "needs-you": [CircleAlert, "text-warning"],
  done: [Check, "text-muted-foreground"],
  failed: [CircleX, "text-destructive"],
  unreachable: [CircleDashed, "text-muted-foreground"],
} as const

export function CrewStateIcon({ state, className }: { state: CrewCellState; className?: string }) {
  const [Icon, color] = states[state]
  return <Icon aria-hidden="true" className={cn("size-3.5 shrink-0", color, className)} />
}
