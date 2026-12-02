import { useRef, useState } from "react"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { SlashSuggestion } from "../../../shared/contracts/projectTools"
import { SlashSuggestions } from "@/components/SlashSuggestions"
import { useCapability } from "@/hooks/useCapability"
import { useSkillAutocomplete } from "@/hooks/useSkillAutocomplete"
import { authFetch } from "@/lib/auth"

vi.mock("@/lib/auth", () => ({ authFetch: vi.fn() }))
vi.mock("@/hooks/useCapability", () => ({ useCapability: vi.fn() }))

const skill = (name: string, filePath = `/skills/${name}/SKILL.md`, source = "user"): SlashSuggestion =>
  ({ name, filePath, description: "", source, type: "skill" })
const catalog = [skill("ponytail"), skill("scientific-brainstorming"), skill("scientific-method")]

function Composer({ submit, enabled = true }: { submit: () => void; enabled?: boolean }) {
  const [text, setText] = useState("")
  const ref = useRef<HTMLTextAreaElement>(null)
  const skills = useSkillAutocomplete(enabled, "/project", "alt", text, setText, ref)
  return (
    <>
      {skills.open && <SlashSuggestions prefix="$" {...skills.picker} />}
      <textarea ref={ref} aria-label="Message" value={text} onFocus={skills.trackCaret}
        onChange={(event) => { skills.handleChange(event); setText(event.currentTarget.value) }}
        onSelect={skills.trackCaret} onBlur={skills.handleBlur}
        aria-activedescendant={skills.activeId}
        onKeyDown={(event) => { if (!skills.handleKeyDown(event) && event.key === "Enter") submit() }}
      />
    </>
  )
}

function seed(entries: SlashSuggestion[]) {
  vi.mocked(authFetch).mockResolvedValue(new Response(JSON.stringify({ suggestions: entries })))
}

function mount(enabled = true) {
  const submit = vi.fn()
  const view = render(<Composer submit={submit} enabled={enabled} />)
  return { field: screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" }), submit, unmount: view.unmount }
}

describe("skill autocomplete", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    Element.prototype.scrollIntoView = vi.fn()
    vi.mocked(useCapability).mockReturnValue(true)
    seed(catalog)
  })

  it("lists once, filters while typing, and lets arrows and Enter insert without sending", async () => {
    const { field, submit } = mount()
    fireEvent.change(field, { target: { value: "$" } })
    await screen.findByText("$ponytail")
    fireEvent.change(field, { target: { value: "$SCI" } })
    expect(screen.queryByText("$ponytail")).not.toBeInTheDocument()
    expect(authFetch).toHaveBeenCalledTimes(1)
    expect(authFetch).toHaveBeenCalledWith("/api/codex/skills?cwd=%2Fproject&instanceId=alt", expect.anything())
    fireEvent.keyDown(field, { key: "ArrowDown" })
    expect(field).toHaveAttribute("aria-activedescendant", "skill-suggestion-1")
    fireEvent.keyDown(field, { key: "Enter" })
    expect(field).toHaveValue("$scientific-method ")
    expect(submit).not.toHaveBeenCalled()
    fireEvent.keyDown(field, { key: "Enter" })
    expect(submit).toHaveBeenCalledTimes(1)
  })

  it("replaces only the skill token mid-draft and places the caret after it", async () => {
    const { field, submit } = mount()
    fireEvent.change(field, { target: { value: "Try $sxyz first", selectionStart: 6, selectionEnd: 6 } })
    await screen.findByText("$scientific-brainstorming")
    fireEvent.keyDown(field, { key: "Tab" })
    expect(field).toHaveValue("Try $scientific-brainstorming first")
    expect(field.selectionStart).toBe("Try $scientific-brainstorming ".length)
    expect(submit).not.toHaveBeenCalled()
  })

  it("inserts the exact skill on click when names collide", async () => {
    seed([skill("audit"), skill("audit", "C:/Project/.agents/skills/audit/SKILL.md", "project")])
    const { field } = mount()
    fireEvent.change(field, { target: { value: "$au" } })
    const source = await screen.findByText("project")
    fireEvent.click(source)
    expect(field).toHaveValue("[$audit](C:/Project/.agents/skills/audit/SKILL.md) ")
  })

  it("dismisses on Escape without altering the draft", async () => {
    const { field } = mount()
    fireEvent.change(field, { target: { value: "$po" } })
    await screen.findByText("$ponytail")
    expect(fireEvent.keyDown(field, { key: "Escape" })).toBe(false)
    expect(field).toHaveValue("$po")
    expect(screen.queryByText("$ponytail")).not.toBeInTheDocument()
  })

  it("does not fetch for guests, other providers, or dollar amounts", async () => {
    const { field, unmount } = mount()
    fireEvent.change(field, { target: { value: "cost $20" } })
    expect(authFetch).not.toHaveBeenCalled()
    vi.mocked(useCapability).mockReturnValue(false)
    fireEvent.change(field, { target: { value: "$sci" } })
    expect(authFetch).not.toHaveBeenCalled()
    vi.mocked(useCapability).mockReturnValue(true)
    unmount()
    const other = mount(false)
    fireEvent.change(other.field, { target: { value: "$sci" } })
    expect(authFetch).not.toHaveBeenCalled()
  })
})
