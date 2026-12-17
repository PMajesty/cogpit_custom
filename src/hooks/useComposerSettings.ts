import { splitInstanceDirName } from "../../shared/session/instances"
import { useCallback, useEffect, useRef, useState } from "react"
import { useDeviceScopedKey } from "@/contexts/DevicePaneContext"
import { modelCapabilities } from "@/hooks/useModelCapabilities"
import { useModelOptions } from "@/hooks/useModelOptions"
import { useNewChatModel } from "@/lib/agents/preferredAccount"
import type { SessionSource } from "@/lib/sessionSource"
import type { ModelFallbackNotice } from "../../shared/session/sessionDigest"
import { capabilitiesFor, DEFAULT_AGENT_KIND, type AgentKind, descriptorFor } from "@/lib/agents"
import { isUltracodeCapableModel } from "@/lib/utils"

/** The home can be composing for a different connection than the open chat. */
export function useComposerModel(kind: AgentKind, instanceId: string, session: SessionSource | null = null, load = true) {
  const options = useModelOptions(kind, instanceId, load)
  const draft = useNewChatModel(kind, instanceId, options)
  const key = useDeviceScopedKey(JSON.stringify([kind, session?.dirName, session?.fileName]))
  const [models, setModels] = useState<Record<string, string>>({})
  const [efforts, setEfforts] = useState<Record<string, string>>({})
  const setSessionModel = useCallback((model: string | ((current: string) => string)) => {
    setModels(previous => {
      const current = previous[key] ?? ""
      const next = typeof model === "function" ? model(current) : model
      return next === current ? previous : { ...previous, [key]: next }
    })
  }, [key])
  const setSessionEffort = useCallback((effort: string) => {
    setEfforts(previous => previous[key] === effort ? previous : { ...previous, [key]: effort })
  }, [key])
  const [childSpeeds, setChildSpeeds] = useState<Record<string, string | undefined>>({})
  const setSessionSubagentTier = useCallback((tier: string | undefined) => {
    setChildSpeeds(prev => prev[key] === tier ? prev : { ...prev, [key]: tier })
  }, [key])
  const selectedModel = session ? models[key] ?? "" : draft.model
  const capabilities = modelCapabilities(kind, selectedModel, options)
  const speed = session ? childSpeeds[key] : draft.subagentTier
  return {
    selectedModel,
    setSelectedModel: session ? setSessionModel : draft.setModel,
    selectedEffort: session ? efforts[key] ?? "" : draft.effort,
    setSelectedEffort: session ? setSessionEffort : draft.setEffort,
    capabilities,
    storedSubagentTier: speed,
    subagentTier: !speed || speed === "default" || capabilities.serviceTiers.some(tier => tier.value === speed) ? speed : "",
    setSubagentTier: session ? setSessionSubagentTier : draft.setSubagentTier,
  }
}

interface UseComposerSettingsOptions {
  agentKind: AgentKind | undefined
  loadModels?: boolean
  /** The model the open session last ran, if one is open. */
  sessionModel: string | undefined
  /** The open session's latest model fallback. */
  modelFallback: ModelFallbackNotice | null
  sessionSource: SessionSource | null
  pendingDirName: string | null
  isLive: boolean
}

/**
 * Owns the model and execution-mode choices shared by new-session creation,
 * active PTY chat, and the composer settings UI.
 */
export function useComposerSettings({
  agentKind,
  loadModels = true,
  sessionModel,
  modelFallback: fallback,
  sessionSource,
  pendingDirName,
  isLive,
}: UseComposerSettingsOptions) {
  const effectiveAgentKind = agentKind ?? DEFAULT_AGENT_KIND

  const instanceId = splitInstanceDirName(sessionSource?.dirName ?? pendingDirName).instanceId
  const {
    selectedModel, setSelectedModel, selectedEffort, setSelectedEffort,
    subagentTier, storedSubagentTier, setSubagentTier,
    capabilities: { fastTier, serviceTiers, imageInput: imageInputAvailable, normalizeEffort },
  } = useComposerModel(effectiveAgentKind, instanceId, sessionSource, loadModels)
  const [contextWindowTokens, setContextWindowTokens] = useState<number | null>(null)
  const [fastModeEnabled, setFastModeEnabled] = useState(false)
  const [selectedServiceTier, setServiceTier] = useState<string | undefined>()
  const [ultracodeEnabled, setUltracodeEnabled] = useState(false)

  const ultracodeAvailable = isUltracodeCapableModel(
    effectiveAgentKind,
    selectedModel || sessionModel,
  )
  const ultracodeActive = ultracodeEnabled && ultracodeAvailable
  const effectiveEffort = normalizeEffort(selectedEffort)
  const fastModeAvailable = !!fastTier
  const serviceTier = selectedServiceTier === undefined ? undefined : serviceTiers.some(tier => tier.value === selectedServiceTier) ? selectedServiceTier : ""
  const fastModeActive = fastModeAvailable && (serviceTier === undefined ? fastModeEnabled : serviceTier === fastTier?.value)

  const [modelFallbackNotice, setModelFallbackNotice] = useState<string | null>(null)
  const lastFallbackRef = useRef<string | null>(null)

  // Ultracode is expensive, so it never rides along: opening another session or
  // starting a new one turns it back off, and only an explicit click (or the
  // opened session's own stored config, applied after this reset) enables it.
  const sessionKey = sessionSource?.fileName ?? null
  const previousSessionKeyRef = useRef(sessionKey)
  useEffect(() => {
    const previous = previousSessionKeyRef.current
    previousSessionKeyRef.current = sessionKey
    // A null predecessor means the composed session just became real — keep the
    // toggle the user set while writing that first message.
    if (previous === null || previous === sessionKey) return
    setUltracodeEnabled(false)
    setContextWindowTokens(null)
  }, [sessionKey])

  useEffect(() => {
    if (!pendingDirName) return
    setUltracodeEnabled(false)
    setContextWindowTokens(null)
  }, [pendingDirName])

  const handleModelRejected = useCallback((rejectedModel: string) => {
    setSelectedModel((current) => current === rejectedModel ? "" : current)
    setModelFallbackNotice(
      `${rejectedModel} is unavailable for this account. Cogpit retried the turn with ${descriptorFor(effectiveAgentKind).displayName}'s default model.`,
    )
  }, [effectiveAgentKind, setSelectedModel])

  const dismissModelFallbackNotice = useCallback(() => {
    setModelFallbackNotice(null)
  }, [])

  useEffect(() => {
    if (!modelFallbackNotice) return
    const timer = setTimeout(() => setModelFallbackNotice(null), 12_000)
    return () => clearTimeout(timer)
  }, [modelFallbackNotice])

  useEffect(() => {
    if (!isLive || !fallback) return
    if (!capabilitiesFor(effectiveAgentKind).modelFallbackNotices) return
    if (lastFallbackRef.current === fallback.id) return
    lastFallbackRef.current = fallback.id
    const original = fallback.originalModel ?? "Fable"
    const replacement = fallback.fallbackModel ?? "Opus"
    const explanation = fallback.explanation ? ` ${fallback.explanation}` : ""
    setModelFallbackNotice(`${original} could not handle this request, so Claude continued with ${replacement}.${explanation}`)
  }, [isLive, fallback, effectiveAgentKind])

  return {
    contextWindowTokens,
    setContextWindowTokens,
    contextWindowAvailable: capabilitiesFor(effectiveAgentKind).configurableContextWindow,
    selectedModel,
    setSelectedModel,
    selectedEffort,
    setSelectedEffort,
    fastModeEnabled,
    serviceTier,
    // Catalog discovery can finish after hydration. Persist the choice, even during that gap.
    storedServiceTier: selectedServiceTier,
    serviceTierAvailable: !!descriptorFor(effectiveAgentKind).serviceTier,
    setServiceTier,
    storedSubagentTier,
    subagentTier,
    setSubagentTier,
    ultracodeEnabled,
    effectiveEffort,
    fastModeAvailable,
    fastModeActive,
    setFastModeEnabled,
    ultracodeAvailable,
    ultracodeActive,
    setUltracodeEnabled,
    imageInputAvailable,
    modelFallbackNotice,
    dismissModelFallbackNotice,
    handleModelRejected,
  }
}
