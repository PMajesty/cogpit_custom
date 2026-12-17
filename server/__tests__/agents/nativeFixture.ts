import { writeFile } from "node:fs/promises"
import { join } from "node:path"

// Native tests only need the loopback provider. A background plugin clone can
// otherwise outlive the worker and keep its disposable profile open on Windows.
export function writeNativeFixture(home: string, model: string, port: number, account?: number, extra = "") {
  const prefix = account === undefined ? "" : `/${account}`
  return writeFile(join(home, "config.toml"), `model = "${model}"
model_provider = "fixture"
features.plugins = false
${extra}
[model_providers.fixture]
name = "Fixture"
base_url = "http://127.0.0.1:${port}${prefix}/v1"
wire_api = "responses"
requires_openai_auth = false
`)
}
