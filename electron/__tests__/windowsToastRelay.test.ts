// @vitest-environment node
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, it, vi } from "vitest"
import { postToastClick, watchToastClicks } from "../windowsToastRelay"

it("delivers persisted and live clicks once and forwards only notification IDs", async () => {
  const profile = await mkdtemp(join(tmpdir(), "cogpit-toast-test-"))
  const id = "40aa0352-31b7-4e1f-bba6-a26766b85f61"
  const click = vi.fn()
  postToastClick(profile, id)
  const stop = watchToastClicks(profile, click)
  try {
    expect(click.mock.calls).toEqual([[id]])
    postToastClick(profile, "../other")
    await vi.waitFor(() => expect(click.mock.calls).toEqual([[id], [null]]))
  } finally {
    stop()
    await rm(profile, { recursive: true, force: true })
  }
})
