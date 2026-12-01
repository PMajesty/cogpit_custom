/** Recognizable commands, described without reproducing arguments or claiming success. */
export function checkCommandCaption(shell: string, running = false): string | null {
  if (/^(?:(?:cargo|go|bun|npm|pnpm|yarn)\s+(?:run\s+)?test\b|(?:pytest|vitest|jest)\b|python(?:3)?\s+-m\s+(?:pytest|unittest)\b)/i.test(shell)) return running ? "Running automated tests" : "Ran automated tests"
  if (/^(?:(?:cargo|go|bun|npm|pnpm|yarn)\s+(?:run\s+)?build\b|dotnet\s+build\b)/i.test(shell)) return running ? "Building the project" : "Ran the project build"
  if (/^(?:git\s+(?:diff|status)\b)/i.test(shell)) return running ? "Checking what changed" : "Checked what changed"
  return null
}
