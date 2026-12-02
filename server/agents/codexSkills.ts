import type { SlashSuggestion } from "../../shared/contracts/projectTools"
import { codexAppServer, type CodexAppServer } from "./codexAppServer"
import type { SkillsListParams, SkillsListResponse } from "./generated/codex-protocol"

export async function listCodexSkills(
  cwd?: string,
  client: Pick<CodexAppServer, "call"> = codexAppServer,
): Promise<SlashSuggestion[]> {
  const params: SkillsListParams = cwd ? { cwds: [cwd] } : {}
  const result = await client.call<SkillsListResponse>("skills/list", params)
  const enabled = new Map<string, SlashSuggestion>()
  for (const { skills } of result.data) {
    for (const skill of skills) {
      if (!skill.enabled || !skill.path || !/^[a-z0-9_-]+$/i.test(skill.name)) continue
      const filePath = skill.path.replaceAll("\\", "/")
      enabled.set(`${skill.name}\0${filePath}`, {
        type: "skill",
        name: skill.name,
        description: skill.interface?.shortDescription || skill.shortDescription || skill.description,
        source: skill.pluginId || (skill.scope === "repo" ? "project" : skill.scope),
        filePath,
      })
    }
  }
  return [...enabled.values()].sort((a, b) => a.name.localeCompare(b.name))
}
