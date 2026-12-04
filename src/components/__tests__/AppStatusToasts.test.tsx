import { act, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AppStatusToasts } from "@/components/AppStatusToasts"
import { __resetEditionUiForTest, markEditionUiUnavailable } from "@/edition/registry"

const mocks = vi.hoisted(() => ({
  dismiss: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}))

vi.mock("sonner", () => ({
  Toaster: ({ theme }: { theme: string }) => <div data-testid="toaster" data-theme={theme} />,
  toast: mocks,
}))

describe("AppStatusToasts", () => {
  it("shows short status notifications and releases the desktop hook on unmount", () => {
    const view = render(<AppStatusToasts activeError={null} modelFallbackNotice={null} dismissModelFallbackNotice={vi.fn()} connectionLost={false} theme="dark" />)
    act(() => window.__cogpitStatusToast?.(JSON.stringify({ title: "Automatic handoff", body: "Switched to Sol", id: "notice" })))
    expect(mocks.info).toHaveBeenCalledWith("Automatic handoff", { description: "Switched to Sol", id: "notice", duration: 6000 })
    view.unmount()
    expect(window.__cogpitStatusToast).toBeUndefined()
  })
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => __resetEditionUiForTest())

  it.each([
    ["layered-light", "light"], ["layered", "dark"], ["light", "light"], ["dark", "dark"], ["oled", "dark"],
  ] as const)("uses %s presentation for status toasts", (theme, mode) => {
    render(<AppStatusToasts activeError={null} modelFallbackNotice={null} dismissModelFallbackNotice={vi.fn()} connectionLost={false} theme={theme} />)
    expect(screen.getByTestId("toaster")).toHaveAttribute("data-theme", mode)
  })

  it("publishes errors, model fallbacks, and connection failures with stable IDs", async () => {
    const clearError = vi.fn()
    const dismissFallback = vi.fn()

    render(
      <AppStatusToasts
        activeError="Unable to load session"
        clearActiveError={clearError}
        modelFallbackNotice="Using the default model"
        dismissModelFallbackNotice={dismissFallback}
        connectionLost
        theme="dark"
      />,
    )

    await waitFor(() => {
      expect(mocks.error).toHaveBeenCalledWith(
        "Unable to load session",
        expect.objectContaining({
          id: "app-error",
          duration: Infinity,
          onDismiss: clearError,
        }),
      )
      expect(mocks.warning).toHaveBeenCalledWith(
        "Using the default model",
        expect.objectContaining({ id: "model-fallback", onDismiss: dismissFallback }),
      )
      expect(mocks.warning).toHaveBeenCalledWith(
        "Connection lost",
        expect.objectContaining({ id: "session-connection" }),
      )
    }, { timeout: 3000 })
  })

  it("cancels the warning when a chat reconnects during navigation", () => {
    vi.useFakeTimers()
    try {
      const props = { activeError: null, modelFallbackNotice: null, dismissModelFallbackNotice: vi.fn(), theme: "dark" as const }
      const view = render(<AppStatusToasts {...props} connectionLost />)
      view.rerender(<AppStatusToasts {...props} connectionLost={false} />)
      act(() => vi.advanceTimersByTime(2000))
      expect(mocks.warning).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })

  it("keeps a missing agent on screen with its install page", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue(null)
    render(
      <AppStatusToasts
        activeError={"Codex isn't installed on this computer.\nInstall it from https://developers.openai.com/codex/cli, or run: npm install -g @openai/codex"}
        modelFallbackNotice={null}
        dismissModelFallbackNotice={vi.fn()}
        connectionLost={false}
        theme="dark"
      />,
    )

    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(
      "Codex isn't installed on this computer.",
      expect.objectContaining({
        description: "Install it from https://developers.openai.com/codex/cli, or run: npm install -g @openai/codex",
        duration: Infinity,
        action: expect.objectContaining({ label: "How to install" }),
      }),
    ))
    mocks.error.mock.calls.at(-1)![1].action.onClick()
    expect(open).toHaveBeenCalledWith("https://developers.openai.com/codex/cli", "_blank", "noopener,noreferrer")
    open.mockRestore()
  })

  it("dismisses status toasts when their conditions clear", async () => {
    render(
      <AppStatusToasts
        activeError={null}
        modelFallbackNotice={null}
        dismissModelFallbackNotice={vi.fn()}
        connectionLost={false}
        theme="light"
      />,
    )

    await waitFor(() => {
      expect(mocks.dismiss).toHaveBeenCalledWith("app-error")
      expect(mocks.dismiss).toHaveBeenCalledWith("model-fallback")
      expect(mocks.dismiss).toHaveBeenCalledWith("session-connection")
    })
  })

  it("says once when the server has features this build lacks the UI for", async () => {
    render(<AppStatusToasts activeError={null} modelFallbackNotice={null} dismissModelFallbackNotice={vi.fn()} connectionLost={false} theme="dark" />)
    expect(mocks.info).not.toHaveBeenCalled()

    act(() => markEditionUiUnavailable())

    await waitFor(() => expect(mocks.info).toHaveBeenCalledOnce())
    expect(mocks.info).toHaveBeenCalledWith(
      "This server offers features this build of Cogpit doesn’t include.",
      { id: "edition-ui-unavailable" },
    )
  })
})
