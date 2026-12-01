export const recapPeriods = [
  { minutes: 15, label: "15 min", description: "past 15 minutes" },
  { minutes: 60, label: "1 hr", description: "past hour" },
  { minutes: 240, label: "4 hrs", description: "past 4 hours" },
  { minutes: 1440, label: "24 hrs", description: "past 24 hours" },
] as const

export type RecapMinutes = typeof recapPeriods[number]["minutes"]
export const DEFAULT_RECAP_MINUTES: RecapMinutes = 60
