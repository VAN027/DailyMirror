// Explicit opt-in: runs real Windows collectors with an isolated, disposable profile.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const cp = require('node:child_process');
require('ts-node').register({
  transpileOnly: true,
  preferTsExts: true,
  compilerOptions: { target: 'es2022' },
});
assert.equal(process.platform, 'win32');
const profile = fs.mkdtempSync(path.resolve('.tmp/activity-smoke-'));
const handlers = new Map();
const hooks = new Map();
const contents = { mainFrame: {} };
const event = { sender: contents, senderFrame: contents.mainFrame };
const runs = [];
const helpers = [];
const originalSpawn = cp.spawn;
cp.spawn = (...args) => {
  const child = originalSpawn(...args);
  helpers.push(child);
  let buffered = '';
  child.stdout.on('data', (chunk) => {
    buffered += chunk;
    const lines = buffered.split('\n');
    buffered = lines.pop();
    for (const line of lines) {
      try {
        const message = JSON.parse(line);
        if (message.state === 'started') runs.push(message.pids);
      } catch {}
    }
  });
  return child;
};
let quitResolve;
let selectedDirectory;
let failDirectorySave = false;
const quit = new Promise((done) => {
  quitResolve = done;
});
const originalLoad = Module._load;
Module._load = function (name, parent, ...args) {
  if (name === './secure-file' && parent.filename.endsWith('activity-recording.ts')) {
    const actual = originalLoad.call(this, name, parent, ...args);
    return {
      ...actual,
      writeSecretFile: (file, payload, label) => {
        if (
          failDirectorySave &&
          file.endsWith('activity-recording.json') &&
          JSON.parse(payload).dataDirectory
        )
          throw new Error('TEST_SAVE_FAILURE');
        return actual.writeSecretFile(file, payload, label);
      },
    };
  }
  if (name === 'electron-log/main') return { warn() {} };
  if (name === 'electron')
    return {
      app: {
        isPackaged: false,
        getPath: () => profile,
        whenReady: async () => {},
        on: (key, value) => hooks.set(key, value),
        quit: () => quitResolve(),
      },
      ipcMain: { handle: (key, value) => handlers.set(key, value) },
      dialog: {
        showOpenDialog: async () => ({
          canceled: !selectedDirectory,
          filePaths: selectedDirectory ? [selectedDirectory] : [],
        }),
        showMessageBox: async () => ({ response: 1 }),
        showSaveDialog: async () => ({
          canceled: false,
          filePath: path.join(profile, 'export.json'),
        }),
      },
      shell: { openPath: async () => '' },
    };
  if (name === './main-window' && parent.filename.endsWith('activity-recording.ts'))
    return { getWin: () => ({ webContents: contents }) };
  return originalLoad.call(this, name, parent, ...args);
};
const recording = require('./activity-recording.ts');
Module._load = originalLoad;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const latest = () => runs.at(-1);
(async () => {
  try {
    recording.initActivityRecording();
    const handle = [...handlers.values()][0];
    const request = (payload) => handle(event, payload);
    const initial = await request({ type: 'state' });
    assert.equal(initial.enabled, false);
    assert.equal(initial.available, true);
    assert.equal(helpers.length, 0);
    assert.equal((await request({ type: 'directory' })).dataPath, initial.dataPath);
    // Bound real AFK detection to this isolated smoke test instead of waiting 3 minutes.
    const afkConfig = path.join(initial.dataPath, 'config', 'aw-watcher-afk');
    fs.mkdirSync(afkConfig, { recursive: true });
    fs.writeFileSync(
      path.join(afkConfig, 'aw-watcher-afk.toml'),
      '[aw-watcher-afk]\ntimeout = 5\npoll_time = 1\n',
    );
    await assert.rejects(handle({ sender: {} }, { type: 'state' }), /ACTIVITY_SENDER/);
    await assert.rejects(
      request({
        type: 'settings',
        settings: { enabled: true, paused: false, excludedApps: ['C:\\private.exe'] },
      }),
      /ACTIVITY_SETTINGS/,
    );
    const settings = { enabled: true, paused: false, excludedApps: [] };
    assert.equal((await request({ type: 'settings', settings })).status, 'recording');
    assert.equal(latest().length, 3);
    const collectorPids = latest().slice();
    assert.ok(collectorPids.every(alive));
    const start = Date.now() - 60000;
    let day;
    for (let attempt = 0; attempt < 15; attempt++) {
      await sleep(1000);
      day = await request({ type: 'day', start, end: Date.now() });
      if (day.slices.some((row) => row.afk !== null)) break;
    }
    assert.ok(
      day.slices.length > 0,
      'foreground app must be captured on an unlocked desktop',
    );
    assert.ok(
      day.slices.some((row) => row.afk !== null),
      'AFK watcher must produce evidence',
    );
    const ownedPids = [...collectorPids, helpers.at(-1).pid];
    const resourceEnv = { ...process.env };
    delete resourceEnv.PSModulePath;
    const resources = JSON.parse(
      cp.execFileSync(
        path.join(
          process.env.SystemRoot,
          'System32/WindowsPowerShell/v1.0/powershell.exe',
        ),
        [
          '-NoProfile',
          '-Command',
          `$items = Get-Process -Id ${ownedPids.join(',')}; @{workingSetBytes=($items | Measure-Object WorkingSet64 -Sum).Sum;startupCpuSeconds=($items | Measure-Object CPU -Sum).Sum} | ConvertTo-Json -Compress`,
        ],
        { encoding: 'utf8', windowsHide: true, env: resourceEnv },
      ),
    );
    const row = day.slices[0];
    await request({
      type: 'annotate',
      id: row.id,
      annotation: { taskId: 'test-task', note: 'local test' },
    });
    day = await request({ type: 'day', start, end: Date.now() });
    const monthEnd = Date.now();
    const month = await request({
      type: 'day',
      start: monthEnd - 30 * 86400000,
      end: monthEnd,
    });
    assert.ok(month.slices.some((item) => item.id === row.id));
    assert.equal(month.annotations[row.id].note, 'local test');
    await assert.rejects(
      request({ type: 'day', start: monthEnd - 33 * 86400000, end: monthEnd }),
      /ACTIVITY_RANGE/,
    );
    assert.equal(
      day.slices.find((item) => item.id === row.id)?.annotation.note,
      'local test',
    );
    assert.equal(
      (await request({ type: 'settings', settings: { ...settings, paused: true } }))
        .status,
      'paused',
    );
    assert.ok(
      collectorPids.every((pid) => !alive(pid)),
      'pause must stop all original components',
    );
    assert.equal(latest().length, 1, 'only history server remains while paused');
    const paused = await request({ type: 'day', start, end: Date.now() });
    await sleep(2200);
    assert.deepEqual(
      (await request({ type: 'day', start, end: Date.now() })).slices,
      paused.slices,
    );
    await request({ type: 'export' });
    const exported = JSON.parse(
      fs.readFileSync(path.join(profile, 'export.json'), 'utf8'),
    );
    assert.ok(exported.slices.length > 0);
    assert.ok(exported.slices.every((item) => !('title' in item) && !('url' in item)));
    assert.equal(exported.annotations[row.id].note, 'local test');
    selectedDirectory = path.join(profile, 'failed storage');
    fs.mkdirSync(selectedDirectory);
    failDirectorySave = true;
    await assert.rejects(request({ type: 'directory' }), /ACTIVITY_DIRECTORY_SAVE/);
    failDirectorySave = false;
    assert.equal(recording.activityState().dataPath, initial.dataPath);
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(profile, 'activity-recording.json'), 'utf8'))
        .dataDirectory,
      undefined,
    );
    selectedDirectory = path.join(profile, 'custom storage 中文');
    fs.mkdirSync(selectedDirectory);
    fs.writeFileSync(path.join(selectedDirectory, 'personal.txt'), 'keep');
    const moved = await request({ type: 'directory' });
    assert.equal(moved.dataPath, path.join(selectedDirectory, 'activity-recording-data'));
    assert.equal(moved.paused, true);
    assert.equal(fs.existsSync(initial.dataPath), true, 'original copy is retained');
    const migratedDay = await request({ type: 'day', start, end: Date.now() });
    assert.equal(
      migratedDay.slices.find((item) => item.id === row.id)?.annotation.note,
      'local test',
    );
    await request({ type: 'settings', settings });
    assert.equal(latest().length, 3);
    let prevented = false;
    hooks.get('before-quit')({
      preventDefault: () => {
        prevented = true;
      },
    });
    await quit;
    assert.ok(prevented);
    assert.ok(
      runs.flat().every((pid) => !alive(pid)),
      'quit leaves no owned collector',
    );
    await request({ type: 'clear' });
    assert.equal(fs.existsSync(path.join(moved.dataPath, 'data')), false);
    assert.equal(
      fs.readFileSync(path.join(selectedDirectory, 'personal.txt'), 'utf8'),
      'keep',
    );
    assert.equal(fs.existsSync(initial.dataPath), true);
    assert.equal(recording.activityState().paused, true);
    console.log(
      JSON.stringify({
        nativeCapture: true,
        afk: true,
        pauseResume: true,
        exportAnnotations: true,
        quitCleanup: true,
        clear: true,
        directoryMigration: true,
        slices: day.slices.length,
        resources,
      }),
    );
  } finally {
    await recording.stopActivityRecording();
    cp.spawn = originalSpawn;
    assert.equal(path.dirname(profile), path.resolve('.tmp'));
    assert.ok(path.basename(profile).startsWith('activity-smoke-'));
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
