"""Configure an isolated Cogpit Codex profile from the Refuseless API catalog."""
import argparse
import json
from pathlib import Path
import subprocess
import sys

DEFAULT_MODEL = "qwen4-35b-abliterated"
BRANDS = {"glm":"GLM", "deepseek":"DeepSeek", "minimax":"MiniMax", "kimi":"Kimi", "qwen4":"Qwen4", "ergo":"Ergo"}


def catalog_row(model):
    slug = model["id"]
    label = " ".join(BRANDS.get(part, part.title()) for part in slug.split("-"))
    price = model.get("pricing", {})
    description = f"Refuseless · {model['context_length']:,} context · ${price.get('input_per_m')} input / ${price.get('output_per_m')} output per million tokens"
    return dict(slug=slug, display_name=label, description=description,
                visibility="list", supported_in_api=True, priority=0 if slug == DEFAULT_MODEL else 1,
                default_reasoning_level=model.get("reasoning_default"),
                supported_reasoning_levels=[dict(effort=e, description=f"Refuseless reasoning: {e}") for e in model.get("reasoning_efforts", [])],
                shell_type="unified_exec", base_instructions="You are a coding assistant running in the Codex CLI. Use the available tools to inspect, edit and test the user's project. Follow the user's requests and the tool permissions.",
                additional_speed_tiers=[], service_tiers=[], experimental_supported_tools=[],
                truncation_policy={"mode":"tokens","limit":10000},
                context_window=model["context_length"], max_context_window=model["context_length"],
                input_modalities=["text", "image"] if model.get("vision") else ["text"],
                parallel_tool_calls=False, supports_reasoning_summaries=False, support_verbosity=False,
                use_responses_lite=False, supports_search_tool=False)


def install(profile, credentials):
    key = json.loads(credentials.read_text(encoding="utf-8-sig"))["apiKey"]
    if not key.isascii() or not all(c.isalnum() or c in "_-" for c in key):
        raise ValueError("Invalid key format")
    options = 'url = "https://api.refuseless.com/v1/models"\nheader = "Authorization: Bearer ' + key + '"\n'
    response = subprocess.run(["curl", "--silent", "--show-error", "--fail", "--max-time", "25", "--config", "-"],
                              input=options, capture_output=True, text=True, check=True)
    rows = [catalog_row(row) for row in json.loads(response.stdout)["data"]]
    if not rows:
        raise ValueError("Provider returned an empty catalog")
    catalog = profile / "refuseless-models.json"
    catalog.with_suffix(".tmp").write_text(json.dumps({"models":rows}, indent=2), encoding="utf-8")
    catalog.with_suffix(".tmp").replace(catalog)
    default = next((r["slug"] for r in rows if r["slug"] == DEFAULT_MODEL), rows[0]["slug"])
    token_command = "import json,sys; print(json.load(open(sys.argv[1], encoding='utf-8-sig'))['apiKey'])"
    config_path = profile / "config.toml"
    original = config_path.read_text(encoding="utf-8-sig") if config_path.exists() else ""
    if original.strip() not in ("", 'cli_auth_credentials_store = "file"') and 'model_provider = "refuseless"' not in original:
        raise ValueError("Select an empty Codex profile")
    if 'model_provider = "refuseless"' not in original:
        config_path.write_text(f"""model = {json.dumps(default)}
model_provider = "refuseless"
model_catalog_json = {json.dumps(str(catalog))}
model_reasoning_effort = "low"
web_search = "disabled"

[model_providers.refuseless]
name = "Refuseless"
base_url = "https://api.refuseless.com/v1"
wire_api = "responses"
supports_websockets = false

[model_providers.refuseless.capabilities]
remote_compaction = "unsupported"

[model_providers.refuseless.auth]
command = {json.dumps(sys.executable)}
args = {json.dumps(["-I", "-c", token_command, str(credentials)])}
""", encoding="utf-8")
    (profile / "refuseless-provider").write_text("refuseless", encoding="utf-8")
    print(f"{len(rows)} models configured in {profile}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("profile", type=Path)
    parser.add_argument("credentials", type=Path)
    opts = parser.parse_args()
    install(opts.profile.resolve(), opts.credentials.resolve())

