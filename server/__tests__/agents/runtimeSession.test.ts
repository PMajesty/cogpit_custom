// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest"
import { instanceSessionId } from "../../../shared/session/instances"

const readIdentity = vi.hoisted(() => vi.fn())
vi.mock("../../agents", () => ({ storeForPath: () => ({ readIdentity }) }))
import { runtimeSessionId } from "../../agents/runtimeSession"

beforeEach(() => readIdentity.mockReset())

it("uses a continuation's header identity and preserves the provider instance", async () => {
  readIdentity.mockResolvedValue({ sessionId: "native-thread" })
  expect(await runtimeSessionId("/rollout.jsonl", "filename-alias")).toBe("native-thread")
  expect(await runtimeSessionId("/rollout.jsonl", instanceSessionId("second", "alias"))).toBe(instanceSessionId("second", "native-thread"))
})

it("keeps the existing identity when the header is absent or unreadable", async () => {
  expect(await runtimeSessionId(null, "original")).toBe("original")
  expect(readIdentity).not.toHaveBeenCalled()
  readIdentity.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("unavailable"))
  expect(await runtimeSessionId("/rollout.jsonl", "original")).toBe("original")
  expect(await runtimeSessionId("/rollout.jsonl", "original")).toBe("original")
})

it("keeps the named account store's qualified thread ID for Stop and live events", async () => {
  const thread = instanceSessionId("second", "native-thread")
  readIdentity.mockResolvedValue({ sessionId: thread })
  expect(await runtimeSessionId("/rollout.jsonl", thread)).toBe(thread)
  expect(await runtimeSessionId("/continuation.jsonl", instanceSessionId("second", "alias"))).toBe(thread)
})
