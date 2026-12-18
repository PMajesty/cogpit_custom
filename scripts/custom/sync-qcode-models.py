"""Refresh exact GPT matches when Cogpit launches a QCode worker."""
import json
import os
from pathlib import Path
import tempfile


def refresh(home, codex_home):
    catalog = home / "qcode-models.json"
    original = catalog.read_bytes()
    data = json.loads(original)
    caches = list(home.parent.glob("*/models_cache.json"))
    caches.append(codex_home / "models_cache.json")
    native = {}
    for path in caches:
        try:
            cache = json.loads(path.read_bytes())
        except (OSError, ValueError):
            continue
        if not isinstance(cache, dict) or not isinstance(cache.get("models"), list):
            continue
        timestamp = cache.get("fetched_at")
        if not isinstance(timestamp, str):
            continue
        for model in cache["models"]:
            slug = model.get("slug") if isinstance(model, dict) else None
            if not isinstance(slug, str) or not slug.startswith("gpt-") or timestamp <= native.get(slug, ("",))[0]:
                continue
            messages = model.get("model_messages")
            levels = model.get("supported_reasoning_levels")
            if not isinstance(messages, dict) or not messages.get("instructions_template") or not isinstance(levels, list) or not levels:
                continue
            if slug == "gpt-6.3-astra":
                budget = messages.get("persistent_turn_budget")
                if not isinstance(budget, dict) or not budget.get("budget_seconds") or not messages.get("persistent_instructions"):
                    continue
                if not any(isinstance(level, dict) and level.get("effort") == "persistent" for level in levels):
                    continue
            native[slug] = timestamp, model

    for index, current in enumerate(data["models"]):
        match = native.get(current["slug"])
        if match:
            # QCode owns the menu order, labels and available routes.
            updated = match[1].copy()
            for key in ("priority", "visibility", "display_name", "supported_in_api"):
                if key in current:
                    updated[key] = current[key]
            data["models"][index] = updated

    if data == json.loads(original):
        return
    with tempfile.NamedTemporaryFile(dir=home, delete=False) as handle:
        temp = Path(handle.name)
    try:
        temp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
        if catalog.read_bytes() == original:
            temp.replace(catalog)
    finally:
        temp.unlink(missing_ok=True)


if __name__ == "__main__":
    # Cogpit sets USERPROFILE to the worker's private home.
    refresh(Path(os.environ["CODEX_HOME"]), Path(__file__).resolve().parents[4] / ".codex")
