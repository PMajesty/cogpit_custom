import { describe, it, expect, afterEach, beforeEach, vi } from "vitest"
import { StrictMode } from "react"
import { act, renderHook } from "@testing-library/react"
import { useComposerModel } from "../useComposerSettings"
import { fallbackModelsFor } from "@/lib/agents/models"
import {
  CATALOG_RETRY_MS,
  CATALOG_TTL_MS,
  loadModelCatalog,
  refreshModelCatalogOnFocus,
  resetModelCatalogFetch,
  useModelOptions,
} from "../useModelOptions"
import {
  getModelOptions,
  resetDynamicModelOptions,
} from "@/lib/utils"
import { authFetch } from "@/lib/auth"

vi.mock("@/lib/auth", () => ({
  authFetch: vi.fn(),
}))

const mockedAuthFetch = vi.mocked(authFetch)

function jsonResponse(body: unknown, ok = true): Response {
  return { ok, json: async () => body } as Response
}

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers()
})

afterEach(() => {
  resetModelCatalogFetch()
  resetDynamicModelOptions()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe("loadModelCatalog", () => {
  it("only offers the qCode default on first launch until the live catalog arrives", async () => {
    vi.stubGlobal("qcodeDesktop", {})
    try {
      const models = [{ value: "from-qcode", label: "qCode" }]
      mockedAuthFetch.mockResolvedValue(jsonResponse({ codex: models }))
      const view = renderHook(() => useModelOptions("codex", "default"))
      expect(view.result.current).toMatchObject([{ value: "", defaultReasoningEffort: "medium" }])
      await act(async () => {})
      expect(view.result.current).toEqual(models)
      view.unmount()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it.each(["default", "studio"])("waits for the composer to be available before discovering %s models", async instance => {
    mockedAuthFetch.mockResolvedValue(jsonResponse({ codex: [{ value: "local", label: "Local" }] }))
    const view = renderHook(({ ready }) => useModelOptions("codex", instance, ready), { initialProps: { ready: false } })
    window.dispatchEvent(new Event("focus"))
    expect(mockedAuthFetch).not.toHaveBeenCalled()
    await act(async () => { view.rerender({ ready: true }) })
    expect(mockedAuthFetch).toHaveBeenCalledOnce()
    expect(view.result.current).toEqual([{ value: "local", label: "Local" }])
    view.unmount()
  })

  it("loads speeds when a named pane reconnects during the initial request", async () => {
    const serviceTiers = [{ value: "ultrafast", label: "Ultrafast" }]
    mockedAuthFetch.mockResolvedValue(jsonResponse({ codex: [{ value: "", label: "Default", serviceTiers }] }))
    const view = renderHook(() => useComposerModel("codex", "work"), { wrapper: StrictMode })
    await act(async () => {})
    expect(view.result.current.capabilities.serviceTiers).toEqual(serviceTiers)
    const picker = renderHook(() => useModelOptions("codex", "work"))
    expect(picker.result.current).toBe(view.result.current.capabilities.options)
    picker.unmount()
    view.unmount()
  })

  it("restores named reasoning before discovery and defers to the refreshed catalog", async () => {
    const model = { value: "private-model", label: "Private", supportedReasoningEfforts: [
      { value: "low", label: "Low" }, { value: "ultra", label: "Ultra" },
    ] }
    mockedAuthFetch.mockResolvedValue(jsonResponse({ codex: [model] }))
    const view = renderHook(() => useComposerModel("codex", "studio"))
    await act(async () => {})
    act(() => view.result.current.setSelectedModel(model.value))
    act(() => view.result.current.setSelectedEffort("ultra"))
    view.unmount()

    let resolveCatalog!: (response: Response) => void
    mockedAuthFetch.mockReturnValue(new Promise<Response>(resolve => { resolveCatalog = resolve }))
    const restored = renderHook(() => useComposerModel("codex", "studio"))
    const selected = () => restored.result.current.capabilities.normalizeEffort(restored.result.current.selectedEffort)
    expect(restored.result.current.selectedModel).toBe(model.value)
    expect(selected()).toBe("ultra")
    const other = renderHook(() => useComposerModel("codex", "team"))
    expect(other.result.current.selectedModel).toBe("")
    expect(other.result.current.capabilities.options.some(row => row.value === model.value)).toBe(false)
    other.unmount()
    await act(async () => resolveCatalog(jsonResponse({ codex: [{
      ...model, supportedReasoningEfforts: model.supportedReasoningEfforts.slice(0, 1),
    }] })))
    expect(selected()).toBe("low")
    restored.unmount()
  })

  it("swaps in dynamic catalogs from /api/models", async () => {
    const claude = [
      { value: "", label: "Default" },
      { value: "claude-fable-5[1m]", label: "Fable" },
    ]
    const codex = [
      { value: "", label: "Default" },
      { value: "gpt-5.6-sol", label: "GPT-5.6 Sol" },
    ]
    const copilot = [
      { value: "", label: "Default" },
      { value: "claude-sonnet-4.6", label: "Claude Sonnet 4.6" },
    ]
    mockedAuthFetch.mockResolvedValue(jsonResponse({ claude, codex, copilot }))

    await loadModelCatalog()

    expect(mockedAuthFetch).toHaveBeenCalledWith("/api/models")
    expect(getModelOptions("claude")).toEqual(claude)
    expect(getModelOptions("codex")).toEqual(codex)
    expect(getModelOptions("copilot")).toEqual(copilot)
  })

  it("keeps static fallbacks for providers the server could not resolve", async () => {
    const codex = [
      { value: "", label: "Default" },
      { value: "gpt-5.6-sol", label: "GPT-5.6 Sol" },
    ]
    mockedAuthFetch.mockResolvedValue(jsonResponse({ claude: null, codex }))

    await loadModelCatalog()

    expect(getModelOptions("claude")).toBe(fallbackModelsFor("claude"))
    expect(getModelOptions("codex")).toEqual(codex)
    expect(getModelOptions("copilot")).toBe(fallbackModelsFor("copilot"))
  })

  it("keeps static fallbacks when the request fails", async () => {
    mockedAuthFetch.mockRejectedValue(new Error("offline"))

    await loadModelCatalog()

    expect(getModelOptions("claude")).toBe(fallbackModelsFor("claude"))
    expect(getModelOptions("codex")).toBe(fallbackModelsFor("codex"))
    expect(getModelOptions("copilot")).toBe(fallbackModelsFor("copilot"))
  })

  it("ignores malformed catalog entries", async () => {
    mockedAuthFetch.mockResolvedValue(
      jsonResponse({ claude: [{ nope: true }], codex: "not-an-array", copilot: [] }),
    )

    await loadModelCatalog()

    expect(getModelOptions("claude")).toBe(fallbackModelsFor("claude"))
    expect(getModelOptions("codex")).toBe(fallbackModelsFor("codex"))
    expect(getModelOptions("copilot")).toBe(fallbackModelsFor("copilot"))
  })

  it("shares one request between concurrent callers", async () => {
    mockedAuthFetch.mockResolvedValue(jsonResponse({ claude: null, codex: null }))

    await Promise.all([loadModelCatalog(), loadModelCatalog()])

    expect(mockedAuthFetch).toHaveBeenCalledTimes(1)
  })

  it("does not refetch while the catalog is fresh", async () => {
    mockedAuthFetch.mockResolvedValue(jsonResponse({ claude: null, codex: null }))

    await loadModelCatalog()
    vi.advanceTimersByTime(CATALOG_TTL_MS - 1)
    await loadModelCatalog()

    expect(mockedAuthFetch).toHaveBeenCalledTimes(1)
  })

  it("refetches once the catalog is stale so a CLI upgrade shows up", async () => {
    const before = [{ value: "", label: "Default" }, { value: "gpt-5.6-sol", label: "GPT-5.6 Sol" }]
    const after = [{ value: "", label: "Default" }, { value: "gpt-6-astra", label: "GPT-6 Astra" }]
    mockedAuthFetch
      .mockResolvedValueOnce(jsonResponse({ codex: before }))
      .mockResolvedValueOnce(jsonResponse({ codex: after }))

    await loadModelCatalog()
    expect(getModelOptions("codex")).toEqual(before)

    vi.advanceTimersByTime(CATALOG_TTL_MS)
    await loadModelCatalog()

    expect(mockedAuthFetch).toHaveBeenCalledTimes(2)
    expect(getModelOptions("codex")).toEqual(after)
  })

  it("retries a failed fetch after a short backoff instead of never", async () => {
    const codex = [{ value: "", label: "Default" }, { value: "gpt-6-astra", label: "GPT-6 Astra" }]
    mockedAuthFetch
      .mockRejectedValueOnce(new Error("server not up yet"))
      .mockResolvedValueOnce(jsonResponse({ codex }))

    await loadModelCatalog()
    await loadModelCatalog()
    expect(mockedAuthFetch).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(CATALOG_RETRY_MS)
    await loadModelCatalog()

    expect(mockedAuthFetch).toHaveBeenCalledTimes(2)
    expect(getModelOptions("codex")).toEqual(codex)
  })

  it("treats a non-OK response like a failure and retries after the backoff", async () => {
    mockedAuthFetch
      .mockResolvedValueOnce(jsonResponse(null, false))
      .mockResolvedValueOnce(jsonResponse({ codex: null }))

    await loadModelCatalog()
    vi.advanceTimersByTime(CATALOG_RETRY_MS)
    await loadModelCatalog()

    expect(mockedAuthFetch).toHaveBeenCalledTimes(2)
  })
})

describe("a machine switched back to", () => {
  it("shows the models it listed last time while they are read again", async () => {
    const studio = [{ value: "", label: "Default" }, { value: "claude-opus-5-5", label: "Opus 5.5" }]
    window.history.replaceState(null, "", "/d/dev_studio/")
    mockedAuthFetch.mockResolvedValue(jsonResponse({ claude: studio }))
    await loadModelCatalog()
    expect(getModelOptions("claude")).toEqual(studio)

    window.history.replaceState(null, "", "/")
    mockedAuthFetch.mockResolvedValue(jsonResponse({ claude: [{ value: "", label: "Default" }] }))
    await loadModelCatalog()

    window.history.replaceState(null, "", "/d/dev_studio/")
    mockedAuthFetch.mockReturnValue(new Promise(() => {}))
    void loadModelCatalog()
    expect(getModelOptions("claude")).toEqual(studio)
    window.history.replaceState(null, "", "/")
  })
})

describe("refreshModelCatalogOnFocus", () => {
  it("reloads a stale catalog when the window regains focus", async () => {
    mockedAuthFetch.mockResolvedValue(jsonResponse({ codex: null }))
    const stop = refreshModelCatalogOnFocus()

    await loadModelCatalog()
    window.dispatchEvent(new Event("focus"))
    expect(mockedAuthFetch).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(CATALOG_TTL_MS)
    window.dispatchEvent(new Event("focus"))
    expect(mockedAuthFetch).toHaveBeenCalledTimes(2)

    stop()
    vi.advanceTimersByTime(CATALOG_TTL_MS)
    window.dispatchEvent(new Event("focus"))
    expect(mockedAuthFetch).toHaveBeenCalledTimes(2)
  })

  it("reloads a stale catalog when the document becomes visible again", async () => {
    mockedAuthFetch.mockResolvedValue(jsonResponse({ codex: null }))
    const stop = refreshModelCatalogOnFocus()

    await loadModelCatalog()
    vi.advanceTimersByTime(CATALOG_TTL_MS)
    document.dispatchEvent(new Event("visibilitychange"))

    expect(mockedAuthFetch).toHaveBeenCalledTimes(2)
    stop()
  })
})
