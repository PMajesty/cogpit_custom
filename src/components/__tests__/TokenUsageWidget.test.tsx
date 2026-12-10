import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"

vi.mock("@/lib/auth", () => ({ authFetch: vi.fn() }))

import { authFetch } from "@/lib/auth"
import { __resetCapabilitiesForTest } from "@/lib/capabilities"
import { formatMinorUnits } from "@/lib/localCommandReports"
import { TokenUsageIndicator } from "@/components/TokenUsageWidget"

const usd = (minor: number) => formatMinorUnits(minor, "USD").replace(/\s/g, " ")

function claudeRuntime(rateLimits: Record<string, unknown>, subscriptionType: string | null = null) {
  vi.mocked(authFetch).mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      available: true,
      account: subscriptionType ? { subscriptionType } : {},
      usage: { subscription_type: subscriptionType, rate_limits: rateLimits },
    }),
  } as Response)
}

async function openUsage(button: HTMLElement): Promise<HTMLElement> {
  await userEvent.setup().click(button)
  return waitFor(() => {
    const popup = document.querySelector<HTMLElement>('[data-slot="popover-content"]')
    if (!popup) throw new Error("usage panel did not open")
    return popup
  })
}

describe("TokenUsageIndicator", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    __resetCapabilitiesForTest()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it.each([
    { used: 100, label: "0%", circles: 1, dash: null },
    { used: 64.5, label: "36%", circles: 2, dash: "35.5 100" },
    { used: 0, label: "100%", circles: 2, dash: null },
  ])("draws the remaining quota without a seam at either limit ($label)", async ({ used, label, circles, dash }) => {
    claudeRuntime({ five_hour: { utilization: used, resets_at: null } })
    render(<TokenUsageIndicator agentKind="claude" />)
    const button = await screen.findByRole("button", { name: `Usage, ${label} remaining` })
    expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true")
    const strokes = button.querySelectorAll("svg circle")
    expect(strokes).toHaveLength(circles)
    expect(strokes[strokes.length - 1].getAttribute("stroke-dasharray")).toBe(dash)
  })

  it("switches between existing Codex profiles even when a profile has no usage", async () => {
    vi.mocked(authFetch).mockImplementation(async (url) => {
      if (url === "/api/provider-instances") return Response.json({ instances: [
        { id: "work", agent: "codex", label: "Work" },
        { id: "old", agent: "codex", label: "Old account", retired: true },
        { id: "other", agent: "claude", label: "Other provider" },
      ] })
      if (url === "/api/codex/runtime?instanceId=work") return Response.json({ available: false })
      return Response.json({ available: true, rateLimits: { rateLimits: { primary: { usedPercent: 96 } } } })
    })
    function Usage() {
      const [instanceId, setInstanceId] = useState("default")
      return <TokenUsageIndicator agentKind="codex" instanceId={instanceId} onAccountChange={setInstanceId} />
    }
    render(<Usage />)
    await openUsage(await screen.findByRole("button", { name: "Usage, 4% remaining" }))
    expect(screen.getByRole("button", { name: "CLI login" })).toHaveAttribute("aria-pressed", "true")
    expect(screen.queryByRole("button", { name: /Old account|Other provider/ })).not.toBeInTheDocument()
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Work" }))
    await openUsage(await screen.findByRole("button", { name: "Usage for Work" }))
    expect(await screen.findByText("Usage unavailable")).toBeInTheDocument()
    await user.click(screen.getByRole("button", { name: "CLI login" }))
    expect(await screen.findByRole("button", { name: "Usage, 4% remaining" })).toBeVisible()
  })

  it("shows remaining credits for an account without plan windows", async () => {
    claudeRuntime({
      five_hour: null,
      seven_day: null,
      extra_usage: { is_enabled: true, used_credits: 1240, monthly_limit: 5000, utilization: 24.8, currency: "USD" },
    })

    render(<TokenUsageIndicator agentKind="claude" />)
    const button = await screen.findByRole("button", { name: /usage/i })
    expect(button).toHaveTextContent("75%")

    const panel = await openUsage(button)
    expect(panel).toHaveTextContent(`${usd(3760)} left`)
    expect(panel).toHaveTextContent(`${usd(5000)} monthly limit`)
    expect(panel).toHaveTextContent("75.2% left")
  })

  it("says when the credits have no monthly limit", async () => {
    claudeRuntime({
      extra_usage: { is_enabled: true, used_credits: 300, monthly_limit: null, utilization: null },
    })

    render(<TokenUsageIndicator agentKind="claude" />)
    const button = await screen.findByRole("button", { name: /usage/i })
    expect(button).toHaveTextContent(usd(300))

    const panel = await openUsage(button)
    expect(panel).toHaveTextContent("No monthly limit")
    expect(panel).not.toHaveTextContent("% left")
  })

  it("keeps the plan percentage for subscribers and lists their credits in minor units", async () => {
    claudeRuntime({
      seven_day: { utilization: 74, resets_at: null },
      extra_usage: { is_enabled: true, used_credits: 850, monthly_limit: 2000, utilization: 42.5 },
    }, "max")

    render(<TokenUsageIndicator agentKind="claude" />)
    const button = await screen.findByRole("button", { name: /usage/i })
    expect(button).toHaveTextContent("26%")

    const panel = await openUsage(button)
    expect(panel).toHaveTextContent(`${usd(1150)} left`)
    expect(panel).toHaveTextContent(`${usd(2000)} monthly limit`)
  })

  it("shows the Codex plan with the ChatGPT workspace it belongs to", async () => {
    vi.mocked(authFetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        available: true,
        account: { account: { type: "chatgpt", email: "a@example.com", planType: "sci_plus", workspaceName: "Acme Research" }, requiresOpenaiAuth: true },
        rateLimits: { rateLimits: { planType: "sci_plus", primary: { usedPercent: 12, windowDurationMins: 300 } } },
      }),
    } as Response)

    render(<TokenUsageIndicator agentKind="codex" />)
    const panel = await openUsage(await screen.findByRole("button", { name: /usage/i }))
    expect(panel).toHaveTextContent("Acme Research")
    expect(panel).toHaveTextContent("Academic Researchers Plus")
  })

  it.each(["default", "work"])("uses a banked reset for %s only after confirmation and refreshes the balance and ring", async instanceId => {
    let count = 1
    const requests: string[] = []
    vi.mocked(authFetch).mockImplementation(async (url, init) => {
      if (url === "/api/provider-instances") return Response.json({ instances: [{ id: "work", agent: "codex", label: "Work" }] })
      if (url === "/api/codex/usage/reset") {
        requests.push(String(init?.body))
        count = 0
        return Response.json({ outcome: "reset" })
      }
      return Response.json({
        available: true,
        rateLimits: {
          accountId: "test-account",
          rateLimits: { primary: { usedPercent: count ? 82 : 0, windowDurationMins: 300 } },
          rateLimitResetCredits: {
            availableCount: count,
            credits: count ? [{ id: "test-credit", status: "available", resetType: "codexRateLimits" }] : [],
          },
        },
      })
    })
    render(<TokenUsageIndicator agentKind="codex" instanceId={instanceId} />)
    const panel = await openUsage(await screen.findByRole("button", { name: /Usage.*18% remaining/ }))
    expect(panel).toHaveTextContent("Banked resets1")
    const user = userEvent.setup()
    const useReset = screen.getByRole("button", { name: "Use reset" })
    await waitFor(() => expect(useReset).toBeEnabled())
    await user.click(useReset)
    expect(requests).toEqual([])
    await user.click(screen.getByRole("button", { name: "Use one reset" }))
    expect(await screen.findByRole("button", { name: /Usage.*100% remaining/ })).toBeVisible()
    expect(panel).toHaveTextContent("Banked resets0")
    expect(requests.map(request => JSON.parse(request))).toEqual([
      { ...(instanceId === "work" && { instanceId }), accountId: "test-account", creditId: "test-credit", idempotencyKey: expect.any(String) },
    ])
    expect(screen.queryByRole("button", { name: "Use reset" })).not.toBeInTheDocument()
  })

  it("reuses the same redemption key when a confirmed request loses its response", async () => {
    const attempts: string[] = []
    let availableCount = 1
    vi.mocked(authFetch).mockImplementation(async (url, init) => {
      if (url === "/api/codex/usage/reset") {
        attempts.push(String(init?.body))
        if (attempts.length === 1) throw new Error("Connection lost")
        availableCount = 0
        return Response.json({ outcome: "alreadyRedeemed" })
      }
      return Response.json({
        available: true,
        rateLimits: {
          accountId: "test-account",
          rateLimits: { primary: { usedPercent: 60 } },
          rateLimitResetCredits: { availableCount, credits: null },
        },
      })
    })
    render(<TokenUsageIndicator agentKind="codex" />)
    await openUsage(await screen.findByRole("button", { name: "Usage, 40% remaining" }))
    const user = userEvent.setup()
    const useReset = screen.getByRole("button", { name: "Use reset" })
    await waitFor(() => expect(useReset).toBeEnabled())
    await user.click(useReset)
    await user.click(screen.getByRole("button", { name: "Use one reset" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("Try again")
    await user.click(screen.getByRole("button", { name: "Use one reset" }))
    await waitFor(() => expect(screen.queryByRole("button", { name: "Use reset" })).not.toBeInTheDocument())
    expect(attempts).toEqual([attempts[0], attempts[0]])
  })

  it("renders nothing for an account with neither plan windows nor credits", async () => {
    claudeRuntime({ extra_usage: { is_enabled: false, used_credits: null, monthly_limit: null } })

    render(<TokenUsageIndicator agentKind="claude" />)
    await waitFor(() => expect(authFetch).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.queryByRole("button", { name: /usage/i })).not.toBeInTheDocument()
  })
})
