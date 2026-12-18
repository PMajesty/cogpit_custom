import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, expect, it, vi } from "vitest"
import type { QCodeStatus } from "../../../shared/contracts/qcode"
import { authFetch } from "@/lib/auth"
import { __resetCapabilitiesForTest } from "@/lib/capabilities"
import { useQCode } from "@/lib/agents/useQCode"
import { formatMinorUnits } from "@/lib/localCommandReports"
import { TokenUsageIndicator } from "../TokenUsageWidget"
import { ProviderAccountsSection } from "../ConfigDialog/ProviderAccountsSection"
import { QCodeMenu } from "../QCodeMenu"
import { ChatInputSettings } from "../ChatInput/ChatInputSettings"
import { SimpleMode } from "@/lib/simpleMode"
import { fallbackModelsFor } from "@/lib/agents/models"
import { resetModelCatalogFetch } from "@/hooks/useModelOptions"

vi.mock("@/lib/auth", async original => ({ ...await original<typeof import("@/lib/auth")>(), authFetch: vi.fn() }))

const profile = { id: "work", agent: "codex", label: "QCode", provider: "qcode", localQCode: true }
const keys = [{ id: "a", label: "First · ••••1234" }, { id: "b", label: "Second · ••••5678" }]
const plan = { name: "Monthly plan", id: "monthly", month: 700, monthlyLimit: 4000, today: 19, dailyLimit: 0 }
const first: QCodeStatus = { activeId: "a", keys, linked: true, quota: { plans: [plan], fetchedAt: 456 } }
const second: QCodeStatus = { activeId: "b", keys, linked: false }
const user = () => userEvent.setup()
const usd = (n: number) => formatMinorUnits(n * 100, "USD").replace(/\s/g, " ")

function mockApi(status: QCodeStatus, response = first) {
  const changes: unknown[] = []
  vi.mocked(authFetch).mockImplementation(async (path, init) => {
    if (path === "/api/provider-instances" || path === "/api/provider-instances?checkSignIn=1") {
      return Response.json({ administer: true, instances: [profile] })
    }
    if (path !== "/api/qcode?instanceId=work") throw new Error("Unexpected route")
    if (init?.method === "POST") {
      changes.push(JSON.parse(String(init.body)))
      status = response
    }
    return Response.json(status)
  })
  return changes
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  __resetCapabilitiesForTest()
  vi.resetAllMocks()
})

it("displays actual monthly remaining quota and switches keys without a session transfer or stale meter", async () => {
  const actions = mockApi(first, second)
  const click = user()
  render(<TokenUsageIndicator agentKind="codex" instanceId="work" />)
  const button = await screen.findByRole("button", { name: /QCode keys and quota, 83% remaining/ })
  await click.click(button)
  expect(await screen.findByText(usd(3300) + " left")).toBeVisible()
  expect(screen.getByText("Spent today (UTC+8)")).toBeVisible()
  expect(screen.getByText(usd(19))).toBeVisible()
  expect(screen.getByRole("progressbar", { name: "Monthly quota remaining" })).toHaveAttribute("aria-valuenow", "82.5")
  await click.click(screen.getByRole("button", { name: keys[1].label }))
  expect(await screen.findByText("Connect quota")).toBeVisible()
  expect(actions).toEqual([{ action: "select", id: "b", activeId: "a" }])
  expect(screen.queryByText("Monthly plan")).toBeNull()
  expect(button).not.toHaveTextContent("83%")
  expect(vi.mocked(authFetch).mock.calls.every(([url]) => String(url).match(/^\/api\/(qcode|provider-instances)/))).toBe(true)
})

it("adds a masked model key through connection settings, clears input and refreshes the dock", async () => {
  const actions = mockApi({ ...first, keys: [keys[0]] }, second)
  const click = user()
  render(<><TokenUsageIndicator agentKind="codex" instanceId="work" /><ProviderAccountsSection active /></>)
  const meter = await screen.findByRole("button", { name: /83% remaining/ })
  await click.click(await screen.findByRole("button", { name: "QCode keys and quota" }))
  await click.click(await screen.findByText("Add key"))
  const field = screen.getByLabelText("QCode API key")
  expect(field).toHaveAttribute("type", "password")
  const secret = "cr_dummySecret5678"
  fireEvent.change(field, { target: { value: secret } })
  fireEvent.change(screen.getByLabelText("Key name"), { target: { value: "Second" } })
  await click.click(screen.getByText("Check and use"))
  await waitFor(() => expect(meter).not.toHaveTextContent("83%"))
  expect(screen.queryByLabelText("QCode API key")).toBeNull()
  expect(actions).toEqual([{ action: "add", key: secret, label: "Second", activeId: "a" }])
  expect(JSON.stringify(localStorage)).not.toContain(secret)
  expect(document.body.innerHTML).not.toContain(secret)
})

it("updates every five minutes and drops expired data without losing key settings on a network failure", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] })
  const fetch = vi.mocked(authFetch).mockResolvedValueOnce(Response.json(first))
    .mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(Response.json(second))
  const { result, unmount } = renderHook(() => useQCode("work", true))
  await act(async () => {})
  expect(result.current.status?.quota).toEqual(first.quota)
  await act(() => vi.advanceTimersByTimeAsync(300_000))
  expect(result.current.status?.quota).toBeUndefined()
  expect(result.current.status?.keys).toEqual(keys)
  expect(result.current.error).toBe("offline")
  await act(() => vi.advanceTimersByTimeAsync(300_000))
  expect(result.current.status).toEqual(second)
  expect(result.current.error).toBeUndefined()
  unmount()
  await vi.advanceTimersByTimeAsync(300_000)
  expect(fetch).toHaveBeenCalledTimes(3)
})

it("shows a prepaid balance without inventing a percentage, including zero", async () => {
  mockApi({ ...first, quota: { fetchedAt: 123, plans: [{ id: "balance", name: "Prepaid", balance: 0 }] } })
  render(<TokenUsageIndicator agentKind="codex" instanceId="work" />)
  const button = await screen.findByRole("button", { name: /QCode keys and quota, .* remaining/ })
  expect(button).toHaveTextContent("$0")
  await user().click(button)
  expect(await screen.findByText("Balance")).toBeVisible()
  expect(screen.queryByRole("progressbar")).toBeNull()
})

it("does not silently replace a chosen plan with the last other plan", async () => {
  mockApi({ ...first, planId: "no-longer-active" })
  render(<TokenUsageIndicator agentKind="codex" instanceId="work" />)
  await user().click(await screen.findByRole("button", { name: "QCode keys and quota" }))
  expect(await screen.findByText(/Choose the plan/)).toBeVisible()
  expect(screen.queryByRole("button", { name: /% remaining/ })).toBeNull()
})

it("binds a read-only token separately and never guesses a plan from response order", async () => {
  const plans = [plan, { id: "daily", name: "Daily plan", today: 5, dailyLimit: 50 }]
  const actions = mockApi(second, { ...second, linked: true, quota: { plans, fetchedAt: 42 } })
  const click = user()
  render(<QCodeMenu instanceId="work" compact />)
  await click.click(screen.getByRole("button", { name: "QCode keys and quota" }))
  await click.click(await screen.findByText("Connect quota"))
  const field = screen.getByLabelText("Read-only quota token")
  expect(field).toHaveAttribute("type", "password")
  fireEvent.change(field, { target: { value: "qot_syntheticReadonlyToken" } })
  await click.click(screen.getByText("Save token"))
  expect(await screen.findByText(/Choose the plan/)).toBeVisible()
  expect(screen.queryByLabelText("Read-only quota token")).toBeNull()
  expect(screen.queryByRole("button", { name: /% remaining/ })).toBeNull()
  await click.click(screen.getByRole("button", { name: "Daily plan" }))
  expect(actions).toEqual([{ action: "token", activeId: "b", token: "qot_syntheticReadonlyToken" },
    { action: "plan", activeId: "b", id: "daily" }])
})

it("lets a QCode user select Persistent for Astra 6.3 once the catalog arrives", async () => {
  vi.stubGlobal("qcodeDesktop", {})
  resetModelCatalogFetch()
  try {
    const codex = fallbackModelsFor("codex").filter(model => model.value.endsWith("-astra"))
    vi.mocked(authFetch).mockResolvedValueOnce(Response.json({ codex }))
    const onEffortChange = vi.fn()
    const settings = (model: string) => (
      <SimpleMode.Provider value={true}>
        <ChatInputSettings agentKind="codex" selectedModel={model} onModelChange={vi.fn()}
          selectedEffort="medium" onEffortChange={onEffortChange} isNewSession />
      </SimpleMode.Provider>
    )
    const { rerender } = render(settings("gpt-6.3-astra"))
    const persistent = await screen.findByRole("option", { name: "Persistent" })
    await user().selectOptions(screen.getByRole("combobox", { name: /Глубина рассуждений/ }), persistent)
    expect(onEffortChange).toHaveBeenCalledWith("persistent")
    rerender(settings("gpt-6.2-astra"))
    expect(screen.queryByRole("option", { name: "Persistent" })).not.toBeInTheDocument()
  } finally {
    vi.unstubAllGlobals()
    resetModelCatalogFetch()
  }
})
