"""DailyMirror launcher for unmodified, pinned ActivityWatch packages (MPL-2.0)."""
import logging
import json
import multiprocessing
import os
from pathlib import Path, PureWindowsPath
import sys


def main():
    multiprocessing.freeze_support()
    root = Path(os.environ["DAILYMIRROR_ACTIVITY_ROOT"])
    if not root.is_absolute():
        raise ValueError("Absolute private data directory required")
    import platformdirs

    # Apply before importing any AW package; no default ActivityWatch directory
    # or shared client queue may be opened, even during argument/config loading.
    for name, folder in (("user_data_dir", "data"), ("user_config_dir", "config"),
                         ("user_cache_dir", "cache"), ("user_log_dir", "log")):
        original = getattr(platformdirs, name)

        def private_dir(appname=None, *args, _original=original, _folder=folder, **kwargs):
            if appname and str(appname).startswith("activitywatch"):
                return str(root / _folder)
            return _original(appname, *args, **kwargs)

        setattr(platformdirs, name, private_dir)
    os.environ.pop("AW_PROFILE", None)
    logging.disable(logging.CRITICAL)
    role = sys.argv.pop(1)
    if role == "server":
        from aw_server.main import main as run
    elif role == "window":
        import aw_watcher_window.main as window
        get_window = window.get_current_window
        excluded = {name.lower() for name in json.loads(os.environ.get("DAILYMIRROR_EXCLUDED_APPS", "[]"))}

        def private_window(*args, **kwargs):
            current = get_window(*args, **kwargs)
            if current is None:
                return None
            name = PureWindowsPath(current.get("app", "")).name
            return {"app": "" if name.lower() in excluded else name, "title": ""}

        # Sanitize before the client's on-disk retry queue, not just the server.
        window.get_current_window = private_window
        run = window.main
    elif role == "afk":
        from aw_watcher_afk.__main__ import main as run
    else:
        raise ValueError("Unknown ActivityWatch role")
    run()


if __name__ == "__main__":
    main()

