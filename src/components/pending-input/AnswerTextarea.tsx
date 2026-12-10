import type { ComponentProps } from "react"
import { Textarea } from "@/components/ui/textarea"

export function AnswerTextarea({ onEnter, ...props }: ComponentProps<typeof Textarea> & { onEnter: () => void }) {
  return <Textarea {...props} onKeyDown={event => {
    if (event.key !== "Enter" || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    event.preventDefault()
    if (!event.repeat) onEnter()
  }} />
}
