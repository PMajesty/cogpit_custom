// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest"
import type { MissionControlQuestion } from "../../../shared/contracts/missionControl"

const pending = vi.hoisted(() => ({ approvals: vi.fn(() => []), questions: vi.fn((): MissionControlQuestion[] => []), plans: vi.fn(() => []) }))
vi.mock("../../agents/runtimes", () => ({ runtimeFor: () => ({ listPendingApprovals: pending.approvals, listPendingQuestions: pending.questions, listPendingPlans: pending.plans }) }))
vi.mock("../../lib/sessionWait", () => ({ readSessionSignals: vi.fn() }))
import { isReadyForUser, withPendingInput } from "../../lib/sessionActivityMonitor"
import { readSessionSignals, type SessionSignals } from "../../lib/sessionWait"

const snapshot: Parameters<typeof withPendingInput>[0] = {
  sessionId: "alias", threadId: "native", status: "processing", agentKind: "codex", urlId: "rollout",
  dirName: "codex__project", cwd: "/work", projectName: "work", isActiveTurn: true, filePath: "/work/rollout.jsonl",
}
beforeEach(() => { pending.approvals.mockReset().mockReturnValue([]); pending.questions.mockReset().mockReturnValue([]); pending.plans.mockReset().mockReturnValue([]) })

it("announces actual pending input even when the transcript still says processing", () => {
  pending.questions.mockReturnValue([{ sessionId: "native", toolUseId: "question-1", askedAt: 1, questions: [{ question: "Which design?", multiSelect: false, options: [] }] }])
  expect(withPendingInput(snapshot)).toMatchObject({ sessionId: "native", status: "deferred", questionText: "Which design?", pendingRequestId: '["question:question-1"]' })
  expect(withPendingInput({ ...snapshot, status: "completed" }).status).toBe("deferred")
})

it("does not turn a normal turn completion into a decision request", () => {
  expect(withPendingInput({ ...snapshot, status: "completed" })).toMatchObject({ status: "completed" })
})

it("alerts after a finished answer only when a goal, worker, or queued message will not continue the work", async () => {
  const idle = { live: true, running: false, agentsRunning: false }
  const activity = vi.fn(() => idle)
  const goalIsOpen = vi.fn(async () => false)
  const signals = {
    runtime: { activity, goalIsOpen },
    activity: idle, startsNext: false, waiting: [],
  } as unknown as SessionSignals
  const lookup = vi.mocked(readSessionSignals)

  lookup.mockResolvedValue({ ...signals, activity: { ...idle, agentsRunning: true } })
  expect(await isReadyForUser(snapshot)).toBe(false)
  lookup.mockResolvedValue({ ...signals, startsNext: true })
  expect(await isReadyForUser(snapshot)).toBe(false)
  expect(goalIsOpen).not.toHaveBeenCalled()

  lookup.mockResolvedValue(signals)
  goalIsOpen.mockResolvedValueOnce(true)
  expect(await isReadyForUser(snapshot)).toBe(false)
  goalIsOpen.mockRejectedValueOnce(new Error("Goal state unavailable"))
  expect(await isReadyForUser(snapshot)).toBe(false)
  activity.mockReturnValueOnce({ ...idle, running: true })
  expect(await isReadyForUser(snapshot)).toBe(false)
  expect(await isReadyForUser(snapshot)).toBe(true)
})
