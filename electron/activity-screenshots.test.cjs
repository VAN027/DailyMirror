const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
require('ts-node').register({
  transpileOnly: true,
  preferTsExts: true,
  compilerOptions: { target: 'es2022' },
});
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-capture-test-'));
const listeners = new Map();
let captures = 0;
let idle = 'active';
let displays = [
  { id: 1, label: 'Main', size: { width: 800, height: 600 }, scaleFactor: 1 },
];
const screenListeners = new Map();
const original = Module._load;
Module._load = function (name, parent, ...rest) {
  if (name === 'electron')
    return {
      app: { getPath: () => directory, on: () => undefined },
      powerMonitor: {
        on: (event, handler) => listeners.set(event, handler),
        getSystemIdleState: () => idle,
      },
      screen: {
        getAllDisplays: () => displays,
        getPrimaryDisplay: () => displays[0],
        on: (event, handler) => screenListeners.set(event, handler),
      },
      desktopCapturer: {
        getSources: async () => {
          captures++;
          return [
            {
              display_id: '1',
              thumbnail: {
                isEmpty: () => false,
                toJPEG: () => Buffer.from('fixture-image'),
                getSize: () => ({ width: 800, height: 600 }),
                resize() {
                  return this;
                },
              },
            },
          ];
        },
      },
    };
  if (name === 'electron-log/main') return { warn: () => {} };
  return original.call(this, name, parent, ...rest);
};
const {
  screenshotSettings,
  canCapture,
  createScreenshotRecorder,
  pickDisplay,
  screenshotTaskContext,
} = require('./activitywatch/screenshots.ts');
Module._load = original;
test.after(() => fs.rmSync(directory, { recursive: true, force: true }));
const state = () => ({
  enabled: true,
  paused: false,
  status: 'recording',
  sample: { state: 'ok', app: 'et.exe', at: Date.now(), receivedAt: Date.now() },
});
test('validates intervals and requires fresh, unexcluded foreground samples', () => {
  for (const intervalSeconds of [0, 29, 30.5, 3601, NaN])
    assert.throws(() =>
      screenshotSettings({ enabled: true, intervalSeconds, displayId: '1' }),
    );
  assert.equal(
    screenshotSettings({ enabled: false, intervalSeconds: 300, displayId: '' }).enabled,
    false,
  );
  assert.equal(canCapture(state(), Date.now()), true);
  for (const change of [
    { paused: true },
    { enabled: false },
    { status: 'error' },
    { sample: { ...state().sample, state: 'excluded' } },
    { sample: { ...state().sample, state: 'locked' } },
    { sample: { ...state().sample, receivedAt: Date.now() - 15000 } },
  ])
    assert.equal(canCapture({ ...state(), ...change }, Date.now()), false);
});
test('defaults off and captures only an explicitly enabled display; lock stops capture', async () => {
  const set = global.setTimeout,
    clear = global.clearTimeout;
  let tick;
  global.setTimeout = (handler) => {
    tick = handler;
    return 1;
  };
  global.clearTimeout = () => undefined;
  try {
    const recorder = createScreenshotRecorder(() => directory, state);
    recorder.init();
    assert.equal(recorder.get().enabled, false);
    assert.equal(tick, undefined);
    recorder.save({ enabled: true, intervalSeconds: 30, displayId: '1' });
    tick();
    for (let i = 0; i < 100 && !recorder.get().lastSavedAt; i++)
      await new Promise((resolve) => set(resolve, 10));
    assert.ok(recorder.get().lastSavedAt);
    assert.equal(fs.readdirSync(path.join(directory, 'screenshots')).length, 1);
    const count = captures;
    listeners.get('lock-screen')();
    idle = 'locked';
    tick();
    await new Promise((resolve) => set(resolve, 20));
    assert.equal(captures, count);
    idle = 'active';
    recorder.save({ enabled: false, intervalSeconds: 30, displayId: '1' });
    assert.equal(
      JSON.parse(fs.readFileSync(path.join(directory, 'screenshot-recording.json')))
        .enabled,
      false,
    );
  } finally {
    global.setTimeout = set;
    global.clearTimeout = clear;
  }
});
test('summary replaces the image only after success; older settings still load', async () => {
  assert.equal(
    screenshotSettings({ enabled: false, intervalSeconds: 300, displayId: '' }).summarize,
    false,
  );
  assert.throws(() =>
    screenshotSettings({
      enabled: true,
      intervalSeconds: 300,
      displayId: '1',
      summarize: true,
      model: 'a\nb',
    }),
  );
  const set = global.setTimeout,
    clear = global.clearTimeout;
  let tick;
  global.setTimeout = (handler) => {
    tick = handler;
    return 1;
  };
  global.clearTimeout = () => undefined;
  const root = fs.mkdtempSync(path.join(directory, 'summary-'));
  const shots = () => fs.readdirSync(path.join(root, 'screenshots'));
  try {
    let failing = false;
    const calls = [];
    const recorder = createScreenshotRecorder(
      () => root,
      state,
      async (jpeg, app, model) => {
        calls.push({ app, model });
        if (failing) throw new Error('PROVIDER');
        return { summary: '编写调度规则', category: '编码' };
      },
    );
    recorder.save({
      enabled: true,
      intervalSeconds: 30,
      displayId: '1',
      summarize: true,
      model: 'vl',
    });
    tick();
    for (let i = 0; i < 100 && !recorder.get().lastSummaryAt; i++)
      await new Promise((resolve) => set(resolve, 10));
    assert.deepEqual(calls[0], { app: 'et.exe', model: 'vl' });
    assert.equal(shots().length, 0);
    assert.equal(recorder.summaries(0, Infinity)[0].summary, '编写调度规则');
    assert.equal(recorder.summaries(0, 1).length, 0);
    failing = true;
    tick();
    for (let i = 0; i < 100 && !recorder.get().summaryError; i++)
      await new Promise((resolve) => set(resolve, 10));
    assert.equal(shots().length, 1);
    assert.equal(recorder.summaries(0, Infinity).length, 1);
  } finally {
    global.setTimeout = set;
    global.clearTimeout = clear;
  }
});
test('summaries can be corrected and deleted without touching other lines', async () => {
  const root = fs.mkdtempSync(path.join(directory, 'edit-'));
  const file = path.join(root, 'screenshot-summaries.jsonl');
  fs.writeFileSync(
    file,
    [
      { at: 1, app: 'a.exe', summary: '旧', category: '编码' },
      { at: 2, app: 'a.exe', summary: '删', category: '文档' },
    ]
      .map((value) => JSON.stringify(value))
      .join('\n') + '\nnot json\n',
  );
  const recorder = createScreenshotRecorder(() => root, state);
  await recorder.updateSummary(1, { summary: ' 新 ', category: '沟通', taskId: 't-1' });
  await recorder.deleteSummary(2);
  assert.deepEqual(recorder.summaries(0, Infinity), [
    {
      at: 1,
      app: 'a.exe',
      summary: '新',
      category: '沟通',
      taskId: 't-1',
      linkSource: 'manual',
      edited: true,
    },
  ]);
  assert.ok(fs.readFileSync(file, 'utf8').includes('not json'));
  await recorder.updateSummary(1, { summary: '新', category: '沟通', taskId: null });
  assert.equal(recorder.summaries(0, Infinity)[0].taskId, undefined);
  await assert.rejects(recorder.deleteSummary(3), /SUMMARY_MISSING/);
  for (const change of [
    { summary: 'x', category: 'hack', taskId: null },
    { summary: ' ', category: '编码', taskId: null },
    { summary: 'x', category: '编码', taskId: '../x' },
  ])
    await assert.rejects(recorder.updateSummary(1, change), /SUMMARY_CHANGE/);
});
test('captures link to the timed task, else to the AI pick; batches only fill gaps', async () => {
  assert.throws(() => screenshotTaskContext({ currentTaskId: '../x', tasks: [] }));
  assert.throws(() =>
    screenshotTaskContext({
      currentTaskId: null,
      tasks: Array.from({ length: 51 }, (_, i) => ({
        id: `t${i}`,
        title: 'x',
        project: '',
      })),
    }),
  );
  const set = global.setTimeout,
    clear = global.clearTimeout;
  let tick;
  global.setTimeout = (handler) => {
    tick = handler;
    return 1;
  };
  global.clearTimeout = () => undefined;
  const root = fs.mkdtempSync(path.join(directory, 'link-'));
  const seen = [];
  try {
    const recorder = createScreenshotRecorder(
      () => root,
      state,
      async (jpeg, app, model, id, context) => {
        seen.push(context);
        return {
          summary: '写规格',
          category: '文档',
          taskId: context ? 'ai-task' : undefined,
        };
      },
    );
    recorder.save({
      enabled: true,
      intervalSeconds: 30,
      displayId: '1',
      summarize: true,
      model: '',
    });
    const tasks = [{ id: 'ai-task', title: '写规格', project: '智能维修' }];
    const next = async (count) => {
      tick();
      for (let i = 0; i < 100 && recorder.summaries(0, Infinity).length < count; i++)
        await new Promise((resolve) => set(resolve, 10));
    };
    recorder.setTaskContext({ currentTaskId: 'timed', tasks });
    await next(1);
    recorder.setTaskContext({ currentTaskId: null, tasks });
    await next(2);
    const [timed, auto] = recorder.summaries(0, Infinity);
    assert.equal(seen[0], undefined);
    assert.deepEqual(seen[1], {
      tasks,
      previous: { summary: '写规格', taskId: 'timed' },
    });
    assert.deepEqual(
      [timed.taskId, timed.linkSource, timed.linkTried],
      ['timed', 'timer', true],
    );
    assert.deepEqual([auto.taskId, auto.linkSource], ['ai-task', 'auto']);
    const file = path.join(root, 'screenshot-summaries.jsonl');
    fs.appendFileSync(
      file,
      [5, 6]
        .map((at) =>
          JSON.stringify({ at, app: 'a.exe', summary: '旧', category: '文档' }),
        )
        .join('\n') + '\n',
    );
    assert.equal(
      await recorder.linkSummaries([
        { at: timed.at, taskId: 'other' },
        { at: 5, taskId: 'other' },
        { at: 6, taskId: null },
      ]),
      2,
    );
    const byAt = new Map(recorder.summaries(0, Infinity).map((item) => [item.at, item]));
    assert.equal(byAt.get(timed.at).taskId, 'timed');
    assert.deepEqual([byAt.get(5).taskId, byAt.get(5).linkSource], ['other', 'auto']);
    assert.deepEqual([byAt.get(6).taskId, byAt.get(6).linkTried], [undefined, true]);
    await assert.rejects(
      recorder.linkSummaries([{ at: 5, taskId: '../x' }]),
      /SUMMARY_CHANGE/,
    );
  } finally {
    global.setTimeout = set;
    global.clearTimeout = clear;
  }
});
test('a renumbered display is found again by label and size, else the primary is used', () => {
  const a = {
    id: 11,
    label: 'DELL U2723QE',
    size: { width: 2560, height: 1440 },
    scaleFactor: 1,
  };
  const b = {
    id: 12,
    label: 'Built-in',
    size: { width: 1920, height: 1080 },
    scaleFactor: 1.25,
  };
  const saved = {
    displayId: '99',
    displayLabel: 'DELL U2723QE',
    displaySize: '2560x1440@1',
  };
  assert.deepEqual(pickDisplay([a, b], 12, saved), { display: a, fallback: false });
  assert.deepEqual(pickDisplay([a, b], 12, { ...saved, displayId: '12' }), {
    display: b,
    fallback: false,
  });
  assert.deepEqual(pickDisplay([b], 12, saved), { display: b, fallback: true });
  assert.deepEqual(
    pickDisplay([a, b], 12, { displayId: '99', displayLabel: '', displaySize: '' }),
    {
      display: b,
      fallback: true,
    },
  );
  assert.equal(pickDisplay([], undefined, saved), undefined);
  assert.equal(
    screenshotSettings({ enabled: false, intervalSeconds: 300, displayId: '' })
      .displayLabel,
    '',
  );
});
test('a missed unlock event does not stop capture once the OS reports unlocked', async () => {
  const set = global.setTimeout,
    clear = global.clearTimeout;
  let tick;
  global.setTimeout = (handler) => {
    tick = handler;
    return 1;
  };
  global.clearTimeout = () => undefined;
  const root = fs.mkdtempSync(path.join(directory, 'unlock-'));
  const recorder = createScreenshotRecorder(() => root, state);
  try {
    recorder.init();
    recorder.save({ enabled: true, intervalSeconds: 30, displayId: '1' });
    listeners.get('lock-screen')();
    tick();
    for (let i = 0; i < 100 && !recorder.get().lastSavedAt; i++)
      await new Promise((resolve) => set(resolve, 10));
    assert.ok(recorder.get().lastSavedAt);
  } finally {
    recorder.save({ enabled: false, intervalSeconds: 30, displayId: '1' });
    global.setTimeout = set;
    global.clearTimeout = clear;
  }
});
test('a renumbered display is re-matched at startup and saved before any capture', () => {
  const root = fs.mkdtempSync(path.join(directory, 'startup-'));
  const file = path.join(directory, 'screenshot-recording.json');
  const before = displays;
  try {
    const recorder = createScreenshotRecorder(() => root, state);
    recorder.save({ enabled: false, intervalSeconds: 300, displayId: '1' });
    assert.equal(JSON.parse(fs.readFileSync(file)).displayLabel, 'Main');
    displays = [{ ...before[0], id: 7 }];
    const restarted = createScreenshotRecorder(() => root, state);
    restarted.init();
    assert.equal(restarted.get().activeDisplayId, '7');
    assert.equal(restarted.get().fallbackDisplay, false);
    assert.equal(JSON.parse(fs.readFileSync(file)).displayId, '7');
    displays = [
      { id: 8, label: 'Other', size: { width: 1024, height: 768 }, scaleFactor: 1 },
    ];
    screenListeners.get('display-removed')();
    assert.deepEqual(
      [restarted.get().activeDisplayId, restarted.get().fallbackDisplay],
      ['8', true],
    );
    assert.equal(JSON.parse(fs.readFileSync(file)).displayId, '7');
  } finally {
    displays = before;
  }
});
