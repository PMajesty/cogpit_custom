import { useEffect } from "react"
import { toast } from "sonner"
import { Toaster } from "@/components/ui/sonner"
import { useIsMobile } from "@/hooks/useIsMobile"
import { useEditionUiUnavailable } from "@/edition/hooks"
import { themeMode, type ThemeId } from "@/lib/themes"
import { descriptorFor } from "@/lib/agents"
import { agentNotInstalledIn } from "../../shared/session/agentFailures"

declare global {
  interface Window { __cogpitStatusToast?: (message: string) => void }
}

interface AppStatusToastsProps {
  activeError: string | null
  clearActiveError?: () => void
  modelFallbackNotice: string | null
  dismissModelFallbackNotice: () => void
  connectionLost: boolean
  theme: ThemeId
}

export function AppStatusToasts({
  activeError,
  clearActiveError,
  modelFallbackNotice,
  dismissModelFallbackNotice,
  connectionLost,
  theme,
}: AppStatusToastsProps) {
  const mobile = useIsMobile()
  useEffect(() => {
    window.__cogpitStatusToast = (message) => {
      try {
        const content = JSON.parse(message) as { title?: unknown; body?: unknown; id?: unknown }
        if (typeof content.title !== "string" || typeof content.body !== "string") return
        toast.info(content.title, { description: content.body, id: typeof content.id === "string" ? content.id : undefined, duration: 6000 })
      } catch { /* Ignore malformed messages from a mismatched app version. */ }
    }
    return () => { delete window.__cogpitStatusToast }
  }, [])
  useEffect(() => {
    if (!activeError) {
      toast.dismiss("app-error")
      return
    }
    // A failed start is the user's work not happening, so it stays until they
    // dismiss it, with the next step attached when there is one.
    const [title, ...rest] = activeError.split("\n")
    const missing = agentNotInstalledIn(activeError)
    const installPage = missing ? descriptorFor(missing).cli.install?.page : null
    toast.error(title, {
      id: "app-error",
      description: rest.join("\n") || undefined,
      duration: Infinity,
      onDismiss: clearActiveError,
      ...(installPage ? { action: { label: "How to install", onClick: () => window.open(installPage, "_blank", "noopener,noreferrer") } } : {}),
    })
  }, [activeError, clearActiveError])

  useEffect(() => {
    if (!modelFallbackNotice) {
      toast.dismiss("model-fallback")
      return
    }
    toast.warning(modelFallbackNotice, {
      id: "model-fallback",
      duration: Infinity,
      onDismiss: dismissModelFallbackNotice,
    })
  }, [dismissModelFallbackNotice, modelFallbackNotice])

  useEffect(() => {
    if (!connectionLost) {
      toast.dismiss("session-connection")
      return
    }
    // Opening another transcript briefly disconnects its predecessor.
    const timer = window.setTimeout(() => {
      toast.warning("Connection lost", {
        id: "session-connection",
        description: "Reconnecting to the live session…",
        duration: Infinity,
      })
    }, 1200)
    return () => {
      window.clearTimeout(timer)
      toast.dismiss("session-connection")
    }
  }, [connectionLost])

  const editionUiUnavailable = useEditionUiUnavailable()
  useEffect(() => {
    if (!editionUiUnavailable) return
    toast.info("This server offers features this build of Cogpit doesn’t include.", { id: "edition-ui-unavailable" })
  }, [editionUiUnavailable])

  return (
    <Toaster
      theme={themeMode(theme)}
      position={mobile ? "bottom-center" : "top-right"}
      offset={mobile ? undefined : { top: 48, right: 80 }}
      closeButton
      visibleToasts={3}
    />
  )
}
