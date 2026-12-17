import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

import { makeProviderUpdateInfo } from "@/__tests__/fixtures"
import * as providerAccounts from "@/lib/agents/providerAccounts"

const mocks = vi.hoisted(() => ({ fetchProviderUpdates: vi.fn() }))
vi.mock("@/lib/providerUpdates", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/providerUpdates")>()),
  fetchProviderUpdates: mocks.fetchProviderUpdates,
}))

import { ChatInputSettings } from "../ChatInputSettings"
import { _resetAgentAvailabilityForTests } from "@/lib/agents/availability"

const missing = (provider: "codex" | "copilot" | "acp") =>
  makeProviderUpdateInfo({ provider, installed: false, binaryPath: null, status: "not-installed" })

beforeEach(() => _resetAgentAvailabilityForTests())
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function openPicker(agentKind: "claude" | "codex", mobile = false) {
  render(<ChatInputSettings mobile={mobile} agentKind={agentKind} onProviderChange={vi.fn()} canChangeAgent selectedModel="" onModelChange={vi.fn()}
    selectedEffort="high" onEffortChange={vi.fn()} isNewSession />)
  fireEvent.click(screen.getByRole("button", { name: /^Connection:/ }))
  return screen.getByRole("dialog", { name: "Choose connection" })
}

describe("provider availability in the picker", () => {
  it("switches between a branded provider and the default account of the same harness", () => {
    mocks.fetchProviderUpdates.mockResolvedValue([makeProviderUpdateInfo()])
    const listing = vi.spyOn(providerAccounts, "useProviderAccounts").mockReturnValue({
      scope: "test",
      listing: { administer: true, instances: [
        { id: "ref-profile", agent: "codex", label: "Refuseless ∞", provider: "refuseless", retired: false },
      ] },
    })
    localStorage.setItem("cogpit-connections:model:codex:ref-profile", "gpt-6.2-astra")
    localStorage.setItem("cogpit-connections:model:codex:ref-profile:effort:gpt-6.2-astra", "xhigh")
    const change = vi.fn()
    const props = { agentKind: "codex" as const, canChangeAgent: true, onProviderChange: change,
      selectedModel: "", onModelChange: vi.fn(), selectedEffort: "", onEffortChange: vi.fn(), isNewSession: true }
    try {
      const { rerender } = render(<ChatInputSettings {...props} instanceId="default" />)
      fireEvent.click(screen.getByRole("button", { name: /^Connection:/ }))
      const profile = screen.getByRole("radio", { name: /Refuseless/ })
      expect(profile).toHaveTextContent("GPT-6.2 Astra · Extra High")
      fireEvent.click(profile)
      expect(change).toHaveBeenLastCalledWith("codex", "ref-profile")
      expect(props.onModelChange).not.toHaveBeenCalled()
      expect(props.onEffortChange).not.toHaveBeenCalled()
      expect(localStorage.getItem("cogpit-connections:last")).toBe("codex:ref-profile")
      rerender(<ChatInputSettings {...props} instanceId="ref-profile" />)
      expect(screen.getByRole("button", { name: /^Connection: Codex · Refuseless/ })).toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: /^Connection:/ }))
      fireEvent.click(screen.getByRole("radio", { name: /Codex · OpenAI/ }))
      expect(change).toHaveBeenLastCalledWith("codex", "default")
      expect(localStorage.getItem("cogpit-connections:last")).toBe("codex:default")
    } finally {
      cleanup()
      localStorage.clear()
      listing.mockRestore()
    }
  })

  it("marks agents this computer does not have and hides an unconfigured ACP agent", async () => {
    mocks.fetchProviderUpdates.mockResolvedValue([makeProviderUpdateInfo(), missing("codex"), missing("copilot"), missing("acp")])
    const panel = openPicker("claude")

    await waitFor(() => expect(within(panel).getByRole("radio", { name: /Codex/ })).toHaveTextContent("CLI not installed"))
    expect(within(panel).getByRole("radio", { name: /Copilot/ })).toHaveTextContent("CLI not installed")
    expect(within(panel).getByRole("radio", { name: /Claude Code · Anthropic/ })).not.toHaveTextContent("CLI not installed")
    expect(within(panel).queryByRole("radio", { name: /ACP/ })).not.toBeInTheDocument()
    expect(within(panel).queryByText("How to install")).not.toBeInTheDocument()
  })

  it("links the install page when the selected agent is missing", async () => {
    mocks.fetchProviderUpdates.mockResolvedValue([makeProviderUpdateInfo(), missing("codex")])
    const panel = openPicker("codex")
    await waitFor(() => expect(within(panel).getByText("How to install").closest("a"))
      .toHaveAttribute("href", "https://developers.openai.com/codex/cli"))
  })

  it("offers an ACP agent once the server can run it", async () => {
    mocks.fetchProviderUpdates.mockResolvedValue([makeProviderUpdateInfo(), makeProviderUpdateInfo({ provider: "acp", binaryPath: "/opt/acp" })])
    const panel = openPicker("claude")
    await waitFor(() => expect(within(panel).getByRole("radio", { name: /ACP/ })).toBeInTheDocument())
  })

  it("says so in the phone's agent list too", async () => {
    mocks.fetchProviderUpdates.mockResolvedValue([makeProviderUpdateInfo(), missing("codex"), missing("acp")])
    openPicker("claude", true)
    await waitFor(() => expect(mocks.fetchProviderUpdates).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole("radio", { name: /Codex/ })).toHaveTextContent("CLI not installed"))
    expect(screen.queryByRole("radio", { name: /ACP/ })).not.toBeInTheDocument()
  })
})
