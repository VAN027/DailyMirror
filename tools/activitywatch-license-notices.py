"""Keep installed dependency notices alongside the frozen AW runtime."""
import importlib.metadata
from pathlib import Path
import re
import shutil
import sys

destination = Path(sys.argv[1]) / "dependencies"
destination.mkdir(parents=True, exist_ok=True)
for distribution in importlib.metadata.distributions():
    name = re.sub(r"[^a-zA-Z0-9_.-]", "_", distribution.metadata["Name"])
    folder = destination / name
    folder.mkdir(exist_ok=True)
    (folder / "METADATA.txt").write_text(distribution.read_text("METADATA") or "", encoding="utf-8")
    for item in distribution.files or []:
        if any(word in str(item).lower() for word in ("license", "copying", "notice")):
            source = Path(distribution.locate_file(item))
            if source.is_file():
                shutil.copyfile(source, folder / re.sub(r"[^a-zA-Z0-9_.-]", "_", str(item)))
