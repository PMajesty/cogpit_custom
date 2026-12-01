import { createServer } from "node:http"
import { expect, it, vi } from "vitest"
import { handleRecap } from "../../routes/projects/recap"
import { generateRecap } from "../../agents/activityRecap"
import { authorizeTranscript } from "../../edition/transcript"
import { mayActHostWide } from "../../edition"

vi.mock("../../agents/activityRecap", () => ({ generateRecap: vi.fn() }))
vi.mock("../../edition/transcript", () => ({ authorizeTranscript: vi.fn() }))
vi.mock("../../edition", () => ({ mayActHostWide: vi.fn() }))

it("only generates a private recap after checking host and transcript ownership", async () => {
  const server = createServer((req, res) => handleRecap(req, res, () => { res.writeHead(404); res.end() }))
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve))
  try {
    const address = server.address()
    if (!address || typeof address === "string") throw new Error("Missing test port")
    const url = "http://127.0.0.1:" + address.port
    const post = (periodMinutes?: unknown) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dirName: "workspace", fileName: "chat.jsonl", periodMinutes }) })
    vi.mocked(mayActHostWide).mockReturnValue(false)
    expect((await post()).status).toBe(403)
    expect(authorizeTranscript).not.toHaveBeenCalled()
    vi.mocked(mayActHostWide).mockReturnValue(true)
    vi.mocked(authorizeTranscript).mockImplementationOnce(async (_req, res) => { res.writeHead(403); res.end(); return null })
    expect((await post()).status).toBe(403)
    expect(generateRecap).not.toHaveBeenCalled()
    vi.mocked(authorizeTranscript).mockResolvedValue({ sessionId: "chat", filePath: "resolved-file", transcriptSessionId: "chat", isRootTranscript: true })
    vi.mocked(generateRecap).mockResolvedValue({ text: "The tests passed.", partial: false })
    const response = await post()
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(await response.json()).toEqual({ text: "The tests passed.", partial: false })
    expect(vi.mocked(authorizeTranscript).mock.lastCall?.slice(2)).toEqual([{ dirName: "workspace", fileName: "chat.jsonl" }, "own"])
    expect(generateRecap).toHaveBeenCalledExactlyOnceWith("resolved-file", 60)
    expect((await post("15")).status).toBe(400)
    expect((await post(240)).status).toBe(200)
    expect(generateRecap).toHaveBeenLastCalledWith("resolved-file", 240)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
