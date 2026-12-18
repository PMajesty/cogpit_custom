"""Install after starting qcode_images.py locally. Run with the selected QCode home as argument."""
import json
from pathlib import Path
import shutil
import sys
import time
import tomllib

from qcode_images import healthy


def replace(path, data):
    tmp = path.with_suffix(path.suffix + ".next-images")
    with tmp.open("xb") as f:
        f.write(data)
    tmp.replace(path)


def install(home, support):
    cfg = home / "config.toml"
    models = home / "qcode-models.json"
    wrapper = support / "bin/codex.cmd"
    relay = wrapper.with_name("qcode_images.py")
    sync = wrapper.with_name("sync-qcode-models.py")
    if relay.read_bytes() != Path(__file__).with_name(relay.name).read_bytes() or not healthy():
        raise SystemExit("Install and start the matching image relay first")
    source = cfg.read_bytes()
    settings = tomllib.loads(source.decode("utf-8-sig"))
    old = "http://127.0.0.1:19542/v1"
    if (settings["model_provider"] != "qcode" or settings["model_providers"]["qcode"]["base_url"] != old
            or source.count(old.encode()) != 1 or models != Path(settings["model_catalog_json"])):
        raise SystemExit("Expected the local QCode profile on port 19542")
    catalog = json.loads(models.read_bytes())
    for item in catalog["models"]:
        if item["slug"].startswith("claude-"):
            item["auto_compact_token_limit"] = min(item.get("auto_compact_token_limit") or 240000,
                                                    item["context_window"] * 8 // 10)
    cmd = wrapper.read_bytes()
    marker = b'set "CODEX_APP_TOOLS_PIPE_PATH="'
    if cmd.count(marker) != 1 or b"qcode_images.py" in cmd or b"sync-qcode-models.py" in cmd:
        raise SystemExit("Unexpected Codex wrapper")
    launch = (f'if /i "%CODEX_HOME%"=="{home}" (\r\n'
              f'  "{sys.executable}" -B "{sync}" 1>nul\r\n'
              '  if errorlevel 1 echo Cogpit could not refresh QCode models. 1>&2\r\n'
              f'  "{sys.executable}" -B "{relay}" --ensure 1>nul\r\n'
              '  if errorlevel 1 exit /b 1\r\n)\r\n').encode("ascii")
    backup = support / "backup" / time.strftime("qcode-images-%Y%m%d-%H%M%S")
    backup.mkdir(parents=True)
    for path in (wrapper, models, cfg):
        shutil.copy2(path, backup / path.name)
    if sync.exists():
        shutil.copy2(sync, backup / sync.name)
    print("Backup", backup)
    replace(sync, Path(__file__).with_name(sync.name).read_bytes())
    replace(wrapper, cmd.replace(marker, launch + marker))
    replace(models, (json.dumps(catalog, indent=2, ensure_ascii=False) + "\n").encode())
    replace(cfg, source.replace(old.encode(), old.replace("19542", "19543").encode()))


if __name__ == "__main__":
    install(Path(sys.argv[1]).resolve(), Path.home() / "AppData/Local/Cogpit")
