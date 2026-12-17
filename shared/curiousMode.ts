export const curiosityLevels = ["off", "curious", "deep", "max"] as const
export type CuriosityLevel = typeof curiosityLevels[number]
export type ActiveCuriosity = Exclude<CuriosityLevel, "off">
export interface CuriousSession { sessionId: string; level: ActiveCuriosity }

/** Old clients and existing chat files use booleans. Missing means no preference was ever set. */
export function curiosityLevel(value: unknown): CuriosityLevel | undefined {
  if (typeof value === "boolean") return value ? "curious" : "off"
  return curiosityLevels.find(level => level === value)
}

export const CURIOUS_OFF = "The user has switched Curious mode off for this chat. Resume the ordinary working style for the current task and stop labeling decisions."

function preference(name: string, exploration: string) {
  return `${name}. I may still be figuring out what I want. Picture me using the result. Follow clues that could change what would help me. Treat past attempts as evidence to revisit.

Save [!CURIOUS] for the occasional discovery I might otherwise miss. Start a short chat paragraph with that marker and a space, and say why it matters to me.

${exploration}`
}

const prompts: Record<CuriosityLevel, string> = {
  off: CURIOUS_OFF,
  curious: preference("Curious", "Point out a promising angle I might have missed along the way. A simple answer can be enough."),
  deep: preference("Deep Curiosity", "I’m especially interested in whether I can skip the step I’m trying to improve. Suggest a concrete way to do that. Try it out when useful."),
  max: preference("Maximum Curiosity", "Exploration is part of the goal. Pursue a question I wouldn’t have thought to ask, even while its value is a hunch. Borrow ideas from distant fields, try them out and let an unexpected discovery change the direction. I welcome longer experiments and dead ends."),
}

export function curiosityPrompt(level: CuriosityLevel): string {
  return prompts[level]
}

export function curiousMessage(message: string, level: CuriosityLevel): string {
  return `${message}\n\n<cogpit-curious-mode>\n${curiosityPrompt(level)}\n</cogpit-curious-mode>`
}
