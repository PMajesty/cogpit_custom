import { describe, expect, it } from "vitest"
import { translateUI } from "../../build/russian"

describe("Russian desktop controls", () => {
  it("translates composer labels without changing request data or account IDs", () => {
    const result = translateUI(`
      const INTERRUPT_LABELS = { codex: "Stop active turn" }
      const request = { codex: "Stop active turn", text: "Send message" }
      function Buttons({ submitLabel = "Send message" }) {
        return <Button submitLabel={busy ? "Steer active turn" : "Send message"} />
      }
    `, "Buttons.tsx")
    expect(result).toContain('INTERRUPT_LABELS = { codex: "Остановить ответ" }')
    expect(result).toContain('request = { codex: "Stop active turn", text: "Send message" }')
    expect(result).toContain('submitLabel = "Отправить сообщение"')
    expect(result).toContain('busy ? "Уточнить текущую задачу" : "Отправить сообщение"')
  })
})
