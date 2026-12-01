// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest"
import type { MissionControlQuestion } from "../../../shared/contracts/missionControl"

const pending = vi.hoisted(() => ({ approvals: vi.fn(() => []), questions: vi.fn((): MissionControlQuestion[] => []), plans: vi.fn(() => []) }))
vi.mock("../../agents/runtimes", () => ({ runtimeFor: () => ({ listPendingApprovals: pending.approvals, listPendingQuestions: pending.questions, listPendingPlans: pending.plans }) }))
import { withPendingInput } from "../../lib/sessionActivityMonitor"

const snapshot: Parameters<typeof withPendingInput>[0] = {
  sessionId: "alias", threadId: "native", status: "processing", agentKind: "codex", urlId: "rollout",
  dirName: "codex__project", cwd: "/work", projectName: "work", isActiveTurn: true,
}
beforeEach(() => { pending.approvals.mockReset().mockReturnValue([]); pending.questions.mockReset().mockReturnValue([]); pending.plans.mockReset().mockReturnValue([]) })

it("announces actual pending input even when the transcript still says processing", () => {
  pending.questions.mockReturnValue([{ sessionId: "native", toolUseId: "question-1", askedAt: 1, questions: [] }])
  expect(withPendingInput(snapshot)).toMatchObject({ sessionId: "native", status: "deferred", pendingRequestId: '["question:question-1"]' })
  expect(withPendingInput({ ...snapshot, status: "completed" }).status).toBe("deferred")
})

it("does not turn a normal turn completion into a decision request", () => {
  expect(withPendingInput({ ...snapshot, status: "completed" })).toMatchObject({ status: "completed" })
})
