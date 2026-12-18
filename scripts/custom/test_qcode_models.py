import json
from pathlib import Path
import runpy
import tempfile
import unittest

refresh = runpy.run_path(str(Path(__file__).with_name("sync-qcode-models.py")))["refresh"]


class TestCatalog(unittest.TestCase):
    def test_exact_native_match_preserves_menu_and_skips_incomplete_caches(self):
        with tempfile.TemporaryDirectory() as root:
            home = Path(root) / "profiles/qcode"
            home.mkdir(parents=True)
            catalog = home / "qcode-models.json"
            menu = dict(slug="gpt-6.3-astra", display_name="Astra", priority=4, visibility="list", supported_in_api=True)
            other = [dict(slug="claude-sonnet-5-5"), dict(slug="gemini-4-neon"), dict(slug="gpt-6.2-astra")]
            catalog.write_text(json.dumps(dict(models=[menu, *other])))
            native = dict(slug=menu["slug"], display_name="Native", priority=0,
                          model_messages=dict(instructions_template="6.3", persistent_instructions="Keep going",
                                              persistent_turn_budget=dict(budget_seconds=86400)),
                          supported_reasoning_levels=[dict(effort="persistent")])
            cache = Path(root) / "models_cache.json"
            cache.write_text(json.dumps(dict(fetched_at="2026-12-17", models=[native, dict(slug="gpt-extra")])))
            account = home.parent / "native"
            account.mkdir()
            incomplete = dict(native, model_messages=dict(instructions_template="stale"))
            (account / "models_cache.json").write_text(json.dumps(dict(fetched_at="2026-12-18", models=[incomplete])))
            (home / "models_cache.json").write_text("{")
            refresh(home, Path(root))
            self.assertEqual(json.loads(catalog.read_bytes())["models"], [{**native, **menu}, *other])
            modified = catalog.stat().st_mtime_ns
            refresh(home, Path(root))
            self.assertEqual(catalog.stat().st_mtime_ns, modified)


if __name__ == "__main__":
    unittest.main()
