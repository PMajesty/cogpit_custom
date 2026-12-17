// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import { descriptorForDirName, NATIVE_NAVIGATION_ENV } from "../../../shared/session/agent-descriptors"
import { instanceDirName, instanceSessionId } from "../../../shared/session/instances"

const mocks = vi.hoisted(() => ({
  runtimeFor: vi.fn(), activity: vi.fn().mockReturnValue({ running: true }),
  records: new Map<string, string[]>(),
}))
vi.mock("../../sessionMetadata", async (original) => ({
  ...await original<typeof import("../../sessionMetadata")>(),
  getSessionMeta: async (filePath: string) => ({
    sessionId: "native-thread", cwd: "/work/repo", isSubagent: false, firstUserMessage: "", lastUserMessage: "",
    userCompletion: mocks.records.has(filePath) ? extractCodexMetadataFromLines(mocks.records.get(filePath)!).userCompletion : undefined,
  }),
  getSessionStatus: async (filePath: string) => ({ status: mocks.records.has(filePath) ? "completed" : "tool_use" }),
}))
vi.mock("../../lib/sessionOrigins", () => ({ sessionParents: async () => new Map() }))
vi.mock("../../agents/runtimes", () => ({ runtimeFor: mocks.runtimeFor }))
import { extractCodexMetadataFromLines } from "../../../shared/session/codex"
import { SessionAlertTracker } from "../../lib/sessionAlertTracker"
import { loadSnapshot, snapshotCandidate } from "../../lib/sessionActivityMonitor"

afterEach(() => {
  vi.unstubAllEnvs()
  mocks.activity.mockReturnValue({ running: true })
  mocks.records.clear()
})

describe("instance notification addresses", () => {
  it("keeps the owning instance in the project, tracker id and liveness check", async () => {
    mocks.runtimeFor.mockReturnValue({ activity: mocks.activity })
    const snapshot = await loadSnapshot({
      agentKind: "codex", instanceId: "account-1", dirName: null, fileName: "rollout.jsonl",
      filePath: "/isolated/account-1/rollout.jsonl", mtimeMs: 123, size: 1,
    })
    expect(snapshot).toMatchObject({ sessionId: instanceSessionId("account-1", "rollout"), instanceId: "account-1", isActiveTurn: true })
    expect(snapshot?.dirName.startsWith(instanceDirName("account-1", "codex__"))).toBe(true)
    expect(mocks.runtimeFor).toHaveBeenCalledWith("codex", "account-1")
    expect(mocks.activity).toHaveBeenCalledWith(instanceSessionId("account-1", "native-thread"))
  })

  it("announces one unphased completion for each owning account even when the transcript mtime stays fixed", async () => {
    vi.stubEnv(NATIVE_NAVIGATION_ENV, "1")
    mocks.activity.mockReturnValue({ running: false })
    mocks.runtimeFor.mockReturnValue({ activity: mocks.activity })
    const tracker = new SessionAlertTracker(1_000)
    const candidates = ["account-1", "account-2"].map(instanceId => ({
      agentKind: "codex" as const, instanceId, dirName: null,
      fileName: "2026/12/11/rollout-00000000-0000-4000-8000-000000000001.jsonl",
      filePath: `/isolated/${instanceId}/unphased.jsonl`, mtimeMs: 1_100, size: 1,
    }))
    const read = (size: number) => Promise.all(candidates.map(async candidate => (await snapshotCandidate({ ...candidate, size }))!))
    expect(tracker.alerts(await read(1))).toEqual([])
    const timestamp = new Date(1_200).toISOString()
    const records = [
      { type: "event_msg", payload: { type: "task_started", turn_id: "shared-native-turn" } },
      { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Done." }] } },
      { type: "event_msg", payload: { type: "task_complete", turn_id: "shared-native-turn", last_agent_message: "Done." } },
    ].map(record => JSON.stringify({ ...record, timestamp }))
    for (const candidate of candidates) mocks.records.set(candidate.filePath, records)
    const alerts = tracker.alerts(await read(1_000))
    expect(alerts.map(({ reason, session }) => [reason, session.instanceId, session.threadId])).toEqual(
      candidates.map(({ instanceId }) => ["userReady", instanceId, instanceSessionId(instanceId, "native-thread")]),
    )
    expect(tracker.alerts(await read(1_000))).toEqual([])
  })

  it.each([
    ["claude", "00000000-0000-4000-8000-000000000001.jsonl", "-work-repo"],
    ["codex", "2026/10/08/rollout-00000000-0000-4000-8000-000000000001.jsonl", null],
    ["copilot", "00000000-0000-4000-8000-000000000001/events.jsonl", null],
  ] as const)("round-trips %s notification URLs to their actual transcript", async (agentKind, fileName, nativeDir) => {
    const snapshot = await loadSnapshot({
      agentKind, instanceId: "account-1", dirName: nativeDir && instanceDirName("account-1", nativeDir), fileName,
      filePath: `/isolated/account-1/${agentKind}/${fileName}`, mtimeMs: 321, size: 1,
    })
    expect(snapshot).not.toBeNull()
    expect(snapshot!.sessionId).toBe(instanceSessionId("account-1", snapshot!.urlId))
    expect(descriptorForDirName(snapshot!.dirName).sessionFile.fileNameFromUrlId(snapshot!.urlId)).toBe(fileName)
  })
})
