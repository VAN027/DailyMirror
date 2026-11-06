"""Checks the privacy boundary before importing real collectors or writing queues."""
import importlib.util
import os
from pathlib import Path
import sys
from types import ModuleType
from unittest.mock import patch

entry = Path(__file__).resolve().parents[1] / "electron/activitywatch/runtime.py"
spec = importlib.util.spec_from_file_location("activity_runtime", entry)
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)
platformdirs = ModuleType("platformdirs")
for name in ("user_data_dir", "user_config_dir", "user_cache_dir", "user_log_dir"):
    setattr(platformdirs, name, lambda *args, **kwargs: "original")
window = ModuleType("aw_watcher_window.main")
package = ModuleType("aw_watcher_window")
package.main = window
result = []
window.get_current_window = lambda: {"app": r"C:\Private\Excel.exe", "title": "SECRET", "url": "SECRET"}
window.main = lambda: result.append(window.get_current_window())
root = Path.cwd() / "isolated-activity-test"
with patch.dict(sys.modules, {"platformdirs": platformdirs, "aw_watcher_window": package, "aw_watcher_window.main": window}), patch.dict(os.environ, {"DAILYMIRROR_ACTIVITY_ROOT": str(root), "DAILYMIRROR_EXCLUDED_APPS": '[]'}), patch.object(sys, "argv", ["runtime", "window"]), patch("logging.disable"):
    runtime.main()
    assert result == [{"app": "Excel.exe", "title": ""}]
    assert platformdirs.user_data_dir("activitywatch") == str(root / "data")
    assert platformdirs.user_data_dir("another-app") == "original"
    result.clear()
    os.environ["DAILYMIRROR_EXCLUDED_APPS"] = '["EXCEL.EXE"]'
    # Restore the collector function before running the entry point a second time.
    window.get_current_window = lambda: {"app": r"C:\Private\Excel.exe", "title": "SECRET"}
    sys.argv = ["runtime", "window"]
    runtime.main()
    assert result == [{"app": "", "title": ""}]
print("ActivityWatch pre-queue privacy checks passed")
