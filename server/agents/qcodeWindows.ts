import { execFile } from "node:child_process"
import { join } from "node:path"

// Pass data only over the private pipes. Arguments and diagnostics must never contain a key.
export function protectQCodeData(operation: "Protect" | "Unprotect", input: string): Promise<string> {
  const exe = join(process.env.SystemRoot || "C:/Windows", "System32/WindowsPowerShell/v1.0/powershell.exe")
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.Security",
    "$bytes = [Convert]::FromBase64String([Console]::In.ReadToEnd())",
    `$result = [Security.Cryptography.ProtectedData]::${operation}($bytes,$null,'CurrentUser')`,
    "[Console]::Write([Convert]::ToBase64String($result))",
  ].join("\n")
  return new Promise((resolve, reject) => {
    const child = execFile(exe, ["-NoProfile", "-NonInteractive", "-Command", script],
      { windowsHide: true, timeout: 10_000 }, (error, stdout) => {
        if (error || !stdout) return reject(new Error("Windows credential storage unavailable"))
        resolve(operation === "Protect" ? stdout : Buffer.from(stdout, "base64").toString("utf8"))
      })
    child.stdin!.on("error", reject)
    child.stdin!.end(operation === "Protect" ? Buffer.from(input).toString("base64") : input)
  })
}
