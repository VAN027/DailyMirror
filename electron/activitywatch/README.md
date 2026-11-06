# DailyMirror ActivityWatch runtime

Reuse the upstream `aw-core`, `aw-client`, `aw-server`, `aw-watcher-window`, and
`aw-watcher-afk` source commits pinned in `tools/build-activitywatch.ps1`. Never
use the user's existing ActivityWatch installation or its data directory.

Build on Windows using `powershell -NoProfile -ExecutionPolicy Bypass -File
tools/build-activitywatch.ps1`. Python is a build dependency only. Generated
`build/activitywatch-runtime/` contains a self-contained executable reused for
the server and both collectors. The DailyMirror Electron builder includes it
and the Job Object supervisor. Root npm dependencies are unchanged.

`runtime.py` redirects upstream directories before importing ActivityWatch and
clears window information before the client's persistent retry queue.
`gateway.ts` independently removes private fields and excluded apps before
storage. Only loopback ephemeral ports are used; they are private internal
endpoints, not an authenticated integration API.

MPL-2.0 notices, pinned source archives, the wrapper source, and dependency
notices accompany the runtime in `licenses/`. Build dependencies are pinned in
`tools/activitywatch-requirements.txt`. The separate ActivityWatch desktop UI
and tray application are not included.

The native folder picker copies stopped storage into a newly reserved managed
child folder. Commit the device-local pointer only after copying succeeds; keep
the original copy. Custom roots require an ownership marker before deletion.
Clearing preserves that marker so the same location can be reused safely.

Run `node --test electron/activity-recording.test.cjs electron/activity-directory.test.cjs` for privacy, directories and timeline
regressions. Actual Windows capture also needs an isolated-profile smoke test;
simulated events do not prove native capture works.
