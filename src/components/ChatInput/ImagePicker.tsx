import { Paperclip } from "lucide-react"
import { useRef } from "react"
import { Button } from "@/components/ui/button"

export function ImagePicker({ add }: { add: (files: FileList) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  return <>
    <input ref={ref} type="file" hidden multiple accept="image/*" onChange={event => {
      if (event.target.files) add(event.target.files)
      event.target.value = ""
    }} />
    <Button type="button" size="icon-sm" variant="ghost" title="Прикрепить изображение" aria-label="Прикрепить изображение" onClick={()=>ref.current?.click()}><Paperclip /></Button>
  </>
}
