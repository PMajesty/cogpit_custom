import type { SlashSuggestion } from "../../../shared/contracts/projectTools"
import { authFetch } from "@/lib/auth"

export async function fetchSkillMentions(cwd: string | null | undefined, instanceId: string, signal: AbortSignal): Promise<SlashSuggestion[]> {
  const params = new URLSearchParams()
  if (cwd) params.set("cwd", cwd)
  if (instanceId !== "default") params.set("instanceId", instanceId)
  const response = await authFetch(params.size ? `/api/codex/skills?${params}` : "/api/codex/skills", { signal })
  if (!response.ok) throw new Error("Couldn’t load skills")
  const { suggestions } = await response.json() as { suggestions: SlashSuggestion[] }
  return suggestions
}
