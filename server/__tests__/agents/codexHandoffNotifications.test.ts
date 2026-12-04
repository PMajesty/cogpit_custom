// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"
const f = vi.hoisted(() => ({
  row: vi.fn(() => ({ name: "porter", cwd: "C:/project" }) as Record<string, string> | undefined),
  deliver: vi.fn(),
}))
vi.mock("../../orchestration/database", () => ({ openDatabase: () => ({ prepare: () => ({ get: f.row }), close() {} }) }))
vi.mock("../../config", () => ({ agentHomeDir: () => "/account" }))
vi.mock("../../lib/notificationDelivery", () => ({ deliverNotification: f.deliver }))
import { notifyModelHandoff } from "../../agents/codexHandoffNotifications"

beforeEach(() => { vi.clearAllMocks(); f.row.mockReturnValue({ name: "porter", cwd: "C:/project" }) })
describe("handoff notifications", () => {
  it("identifies the chat and lets the focused desktop show a status toast", async () => {
    await notifyModelHandoff("chat", "fallback", "gpt-6.2-astra")
    expect(f.deliver).toHaveBeenCalledWith({
      title: "Automatic handoff · porter",
      body: "Switched to GPT-6.1 Sol for this segment. Next: GPT-6.2 Astra.",
      foregroundToast: true,
      nav: { sessionId: "chat", dirName: expect.stringMatching(/^codex__/) },
    })
  })
  it("reports return without implying another temporary turn and tolerates missing metadata", async () => {
    f.row.mockReturnValue(undefined)
    await notifyModelHandoff("chat", "returned", "gpt-6.2-astra", "C:/project")
    expect(f.deliver).toHaveBeenCalledWith(expect.objectContaining({ title: "Automatic handoff · Chat chat", body: "Segment finished. Back to GPT-6.2 Astra." }))
  })
})
