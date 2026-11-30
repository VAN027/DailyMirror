const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
require('ts-node').register({ transpileOnly: true, preferTsExts: true });
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-ai-unit-'));
assert.equal(path.dirname(directory), path.resolve(os.tmpdir()));
const handlers = new Map();
const contents = { mainFrame: {} };
let available = true;
let fetcher;
let requests = [];
let encryptions = 0;
const original = Module._load;
Module._load = function (name, parent, ...rest) {
  if (name === 'electron')
    return {
      app: { getPath: () => directory, whenReady: () => Promise.resolve() },
      ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
      net: {
        fetch: (...args) => {
          requests.push(args);
          return fetcher(...args);
        },
      },
      safeStorage: {
        isEncryptionAvailable: () => available,
        getSelectedStorageBackend: () => 'gnome_libsecret',
        encryptString: (value) => {
          encryptions++;
          return Buffer.from('encrypted:' + value);
        },
        decryptString: (value) => value.toString().slice(10),
      },
    };
  if (name === './main-window' && parent.filename.endsWith('ai-settings.ts'))
    return { getWin: () => ({ webContents: contents }) };
  if (name === 'electron-log/main') return { warn: () => {} };
  return original.call(this, name, parent, ...rest);
};
const ai = require('./ai-settings.ts');
Module._load = original;
ai.initAiSettingsIpc();
const sender = { sender: contents, senderFrame: contents.mainFrame };
const input = (more = {}) => ({
  id: 'request-1',
  text: '晚上七点钟喊我去吃饭',
  today: '2026-11-02',
  ...more,
});
const draft = {
  title: '吃饭',
  date: '2026-11-02',
  time: '19:00',
  remind: true,
  needsTimeConfirmation: false,
};
const completion = (value) =>
  new Response(
    JSON.stringify({
      choices: [
        {
          message: { content: typeof value === 'string' ? value : JSON.stringify(value) },
        },
      ],
    }),
  );
const configure = () =>
  ai.saveAiSettings({
    enabled: true,
    baseUrl: 'https://model.example/v1',
    model: 'test-model',
    apiKey: 'secret-key',
  });
test.beforeEach(() => {
  available = true;
  requests = [];
  encryptions = 0;
  fetcher = async () => completion(draft);
  const file = path.join(directory, 'ai-settings.encrypted');
  if (fs.existsSync(file)) fs.unlinkSync(file);
});
test.after(() => fs.rmSync(directory, { recursive: true, force: true }));
test('defaults off and returns no plaintext key', () => {
  const state = ai.getAiSettings();
  assert.equal(state.enabled, false);
  assert.equal(state.hasKey, false);
  assert.equal('apiKey' in state, false);
});
test('encrypts settings, preserves a masked key and can remove it', () => {
  configure();
  assert.ok(encryptions);
  assert.equal(
    fs
      .readFileSync(path.join(directory, 'ai-settings.encrypted'), 'utf8')
      .includes('secret-key'),
    false,
  );
  assert.equal(ai.getAiSettings().hasKey, true);
  ai.saveAiSettings({
    enabled: true,
    baseUrl: 'https://model.example/v1',
    model: 'another',
  });
  assert.equal(ai.getAiSettings().hasKey, true);
  ai.saveAiSettings({ enabled: false, baseUrl: '', model: '', apiKey: '' });
  assert.equal(ai.getAiSettings().hasKey, false);
});
test('validates destinations and required settings', () => {
  for (const value of [
    'file:///test',
    'https://user:pass@x.test/v1',
    'https://x.test/v1?key=x',
    'http://remote.test/v1',
  ])
    assert.throws(() => ai.completionUrl(value), /CONFIG/);
  assert.equal(
    ai.completionUrl('http://127.0.0.1:1234/v1/'),
    'http://127.0.0.1:1234/v1/chat/completions',
  );
  assert.equal(
    ai.completionUrl('https://x.test/v1/chat/completions'),
    'https://x.test/v1/chat/completions',
  );
  assert.throws(
    () => ai.saveAiSettings({ enabled: true, baseUrl: '', model: '' }),
    /CONFIG/,
  );
});
test('refuses to persist secrets without OS encryption', () => {
  available = false;
  assert.throws(configure, /STORAGE/);
  assert.equal(fs.existsSync(path.join(directory, 'ai-settings.encrypted')), false);
});
test('disabled AI never calls a provider', async () => {
  assert.deepEqual(await ai.organizeVoice(input()), { status: 'disabled' });
  assert.equal(requests.length, 0);
});

const reviewInput = () => ({
  id: 'review-test',
  start: '2026-11-06',
  end: '2026-11-06',
  language: 'zh',
  sources: [
    {
      id: 'task:1',
      day: '2026-11-06',
      kind: 'completed',
      text: '提交周报',
      project: '日常',
      minutes: 20,
    },
  ],
});
const reviewDraft = () => ({
  intro: '完成周报',
  completed: [{ text: '提交周报', sourceIds: ['task:1'] }],
  progress: [],
  pending: [],
  suggestion: null,
});
test('work reviews are opt-in and use the existing encrypted provider settings', async () => {
  assert.equal((await ai.generateWorkReview(reviewInput())).status, 'disabled');
  assert.equal(requests.length, 0);
  configure();
  fetcher = async () => completion(reviewDraft());
  assert.deepEqual(await ai.generateWorkReview(reviewInput()), {
    status: 'ok',
    draft: reviewDraft(),
  });
  const body = JSON.parse(requests[0][1].body);
  assert.equal(body.model, 'test-model');
  assert.equal(JSON.parse(body.messages[1].content).sources[0].text, '提交周报');
  const extra = reviewInput();
  extra.sources[0].windowTitle = 'must remain local';
  requests = [];
  await ai.generateWorkReview(extra);
  assert.equal(
    JSON.parse(requests[0][1].body).messages[1].content.includes('must remain local'),
    false,
  );
});
test('work reviews reject fabricated sources and unsupported completion claims', async () => {
  configure();
  const draft = reviewDraft();
  draft.completed[0].sourceIds = ['fabricated'];
  fetcher = async () => completion(draft);
  assert.equal((await ai.generateWorkReview(reviewInput())).error, 'INVALID_RESULT');
  fetcher = async () => completion(reviewDraft());
  const input = reviewInput();
  input.sources[0].kind = 'progress';
  assert.equal((await ai.generateWorkReview(input)).error, 'INVALID_RESULT');
});
test('work reviews validate bounds, dates and IPC sender', async () => {
  configure();
  const input = reviewInput();
  input.sources[0].day = '2026-11-07';
  assert.equal((await ai.generateWorkReview(input)).error, 'CONFIG');
  assert.equal(requests.length, 0);
  await assert.rejects(
    handlers.get('AI_WORK_REVIEW')({ sender: {}, senderFrame: {} }, reviewInput()),
    /Invalid AI settings sender/,
  );
});
test('organizes through a compatible endpoint and sends no tools', async () => {
  configure();
  assert.deepEqual(await ai.organizeVoice(input()), { status: 'ok', draft });
  const [url, options] = requests[0];
  assert.equal(url, 'https://model.example/v1/chat/completions');
  assert.equal(options.headers.Authorization, 'Bearer secret-key');
  assert.equal(options.redirect, 'error');
  const body = JSON.parse(options.body);
  assert.equal(body.model, 'test-model');
  assert.equal(body.tools, undefined);
  assert.equal(body.stream, false);
});
test('test connection sends only a test message', async () => {
  configure();
  assert.deepEqual(await ai.testAiConnection(), { ok: true });
  const body = JSON.parse(requests[0][1].body);
  assert.deepEqual(body.messages, [{ role: 'user', content: 'Reply with OK only.' }]);
});
test('validates input before sending it', async () => {
  configure();
  for (const fields of [
    { today: '2026-02-30' },
    { id: 'bad id' },
    { text: 'x'.repeat(4001) },
    { existingSchedule: { date: null, time: '19:00', remind: true } },
  ])
    assert.equal((await ai.organizeVoice(input(fields))).status, 'error');
  assert.equal(requests.length, 0);
});
test('strictly validates model output and supports fenced JSON', () => {
  assert.deepEqual(
    ai.parseAiDraft('```json\n' + JSON.stringify(draft) + '\n```', false),
    draft,
  );
  for (const value of [
    { ...draft, date: '2026-02-30' },
    { ...draft, time: '25:00' },
    { ...draft, date: null },
    { ...draft, title: '' },
    { ...draft, needsTimeConfirmation: undefined },
  ])
    assert.throws(() => ai.parseAiDraft(JSON.stringify(value), false), /INVALID_RESULT/);
  assert.equal(ai.parseAiDraft(JSON.stringify({ ...draft, title: '' }), true).title, '');
});
test('uncertain time cannot become a guessed reminder', () => {
  const value = ai.parseAiDraft(
    JSON.stringify({ ...draft, needsTimeConfirmation: true }),
    false,
  );
  assert.equal(value.time, null);
  assert.equal(value.remind, false);
});
test('provider errors do not expose response content or credentials', async () => {
  configure();
  fetcher = async () => new Response('secret-key private transcript', { status: 401 });
  assert.deepEqual(await ai.organizeVoice(input()), { status: 'error', error: 'AUTH' });
  fetcher = async () => {
    throw Error('secret-key');
  };
  assert.deepEqual(await ai.organizeVoice(input()), {
    status: 'error',
    error: 'NETWORK',
  });
});
test('rejects oversized or malformed model responses', async () => {
  configure();
  fetcher = async () => new Response('x'.repeat(131073));
  assert.deepEqual(await ai.organizeVoice(input()), {
    status: 'error',
    error: 'INVALID_RESULT',
  });
  fetcher = async () => completion('not JSON');
  assert.deepEqual(await ai.organizeVoice(input()), {
    status: 'error',
    error: 'INVALID_RESULT',
  });
});
const waitForAbort = (_url, options) =>
  new Promise((_resolve, reject) =>
    options.signal.addEventListener('abort', () => reject(new Error('aborted')), {
      once: true,
    }),
  );
test('cancel aborts a pending provider request', async () => {
  configure();
  fetcher = waitForAbort;
  const pending = ai.organizeVoice(input());
  handlers.get('AI_CANCEL_VOICE')(sender, 'request-1');
  assert.deepEqual(await pending, { status: 'error', error: 'CANCELLED' });
});
test('configuration changes abort pending requests', async () => {
  configure();
  fetcher = waitForAbort;
  const pending = ai.organizeVoice(input());
  ai.saveAiSettings({
    enabled: false,
    baseUrl: 'https://model.example/v1',
    model: 'test-model',
  });
  assert.deepEqual(await pending, { status: 'error', error: 'CANCELLED' });
});
test('bounds provider request time', async (t) => {
  configure();
  fetcher = waitForAbort;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const pending = ai.organizeVoice(input());
    t.mock.timers.tick(30000);
    assert.deepEqual(await pending, { status: 'error', error: 'TIMEOUT' });
  } finally {
    t.mock.timers.reset();
  }
});
test('rejects IPC from another window or frame', async () => {
  for (const fn of handlers.values()) {
    await assert.rejects(
      async () => fn({ sender: {}, senderFrame: {} }, 'x'),
      /Invalid AI settings sender/,
    );
  }
});

test('does not accept a model guess for an unspecified AM/PM clock', async () => {
  configure();
  const result = await ai.organizeVoice(input({ text: '七点钟喊我去吃饭' }));
  assert.equal(result.draft.time, null);
  assert.equal(result.draft.remind, false);
  assert.equal(result.draft.needsTimeConfirmation, true);
});

test('parses separate task drafts with independent plan and deadline fields', () => {
  const tasks = [
    { ...draft, deadlineDate: null, deadlineTime: null },
    {
      ...draft,
      title: '交周报',
      date: '2026-11-03',
      time: null,
      remind: false,
      deadlineDate: '2026-11-06',
      deadlineTime: null,
    },
  ];
  assert.deepEqual(ai.parseAiDrafts(JSON.stringify({ tasks }), false), tasks);
  for (const tasks of [
    [],
    Array(21).fill(draft),
    [{ ...draft, deadlineDate: '2026-02-30' }],
    [{ ...draft, deadlineTime: '19:00' }],
  ])
    assert.throws(
      () => ai.parseAiDrafts(JSON.stringify({ tasks }), false),
      /INVALID_RESULT/,
    );
});
test('retains reminder intention when the model requests time confirmation', () => {
  const parsed = ai.parseAiDraft(
    JSON.stringify({ ...draft, time: null, needsTimeConfirmation: true }),
    false,
  );
  assert.equal(parsed.time, null);
  assert.equal(parsed.remind, false);
  assert.equal(parsed.requestedReminder, true);
});
test('checks each source segment without contaminating other task clocks', async () => {
  configure();
  const text = '七点提醒我吃饭，另外明天下午三点开会';
  fetcher = async () =>
    completion({
      tasks: [
        { ...draft, sourceText: '七点提醒我吃饭' },
        {
          ...draft,
          title: '开会',
          date: '2026-11-03',
          time: '15:00',
          remind: false,
          sourceText: '明天下午三点开会',
        },
      ],
    });
  const result = await ai.organizeVoice(input({ text }));
  assert.equal(result.drafts.length, 2);
  assert.equal(result.drafts[0].needsTimeConfirmation, true);
  assert.equal(result.drafts[1].time, '15:00');
});
test('rejects invented source wording', async () => {
  configure();
  fetcher = async () => completion({ ...draft, sourceText: '未说过的内容' });
  assert.equal((await ai.organizeVoice(input())).error, 'INVALID_RESULT');
});
test('requires confirmation of afternoon seven rather than silently accepting it', async () => {
  configure();
  const result = await ai.organizeVoice(input({ text: '下午七点钟喊我去吃饭' }));
  assert.equal(result.draft.needsTimeConfirmation, true);
  assert.equal(result.draft.requestedReminder, true);
});

test('work reviews accept up to the requested number of suggestions and a wording preference', async () => {
  configure();
  const item = { text: '继续提交周报', sourceIds: ['task:1'] };
  fetcher = async () =>
    completion({ ...reviewDraft(), suggestion: undefined, suggestions: [item, item] });
  const result = await ai.generateWorkReview({
    ...reviewInput(),
    maxSuggestions: 2,
    style: '每条以动词开头',
  });
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.draft.suggestions, [item, item]);
  assert.deepEqual(result.draft.suggestion, item);
  const body = JSON.parse(requests[requests.length - 1][1].body);
  assert.match(body.messages[0].content, /每条以动词开头/);
  fetcher = async () =>
    completion({
      ...reviewDraft(),
      suggestion: undefined,
      suggestions: [item, item, item],
    });
  assert.equal(
    (await ai.generateWorkReview({ ...reviewInput(), maxSuggestions: 2 })).error,
    'INVALID_RESULT',
  );
  assert.equal(
    (await ai.generateWorkReview({ ...reviewInput(), maxSuggestions: 4 })).error,
    'CONFIG',
  );
});
test('screenshot summaries are parsed strictly', () => {
  assert.deepEqual(
    ai.parseScreenshotSummary('```json\n{"summary":" 写周报 ","category":"文档"}\n```'),
    { summary: '写周报', category: '文档' },
  );
  assert.equal(
    ai.parseScreenshotSummary('{"summary":"x","category":"hack"}').category,
    '其他',
  );
  for (const bad of [
    '{}',
    '{"summary":" "}',
    JSON.stringify({ summary: 'x'.repeat(201) }),
  ])
    assert.throws(() => ai.parseScreenshotSummary(bad));
  const ids = new Set(['t1']);
  assert.equal(
    ai.parseScreenshotSummary('{"summary":"x","category":"文档","taskId":"t1"}', ids)
      .taskId,
    't1',
  );
  for (const taskId of ['"invented"', 'null'])
    assert.equal(
      ai.parseScreenshotSummary(
        `{"summary":"x","category":"文档","taskId":${taskId}}`,
        ids,
      ).taskId,
      undefined,
    );
});
test('activity summaries can support progress but never a completion', async () => {
  configure();
  const input = reviewInput();
  input.sources.push({
    id: 'activity:2026-11-06:编码',
    day: '2026-11-06',
    kind: 'activity',
    text: '编码：写调度规则',
    project: '',
    minutes: 0,
  });
  const draft = reviewDraft();
  draft.progress = [{ text: '推进调度规则', sourceIds: ['activity:2026-11-06:编码'] }];
  fetcher = async () => completion(draft);
  assert.equal((await ai.generateWorkReview(input)).status, 'ok');
  draft.completed = [{ text: '完成调度规则', sourceIds: ['activity:2026-11-06:编码'] }];
  fetcher = async () => completion(draft);
  assert.equal((await ai.generateWorkReview(input)).error, 'INVALID_RESULT');
});
test('summary matching returns only known tasks, in input order', async () => {
  const input = {
    id: 'match-1',
    tasks: [{ id: 't1', title: '修订调度规格', project: '智能维修' }],
    summaries: ['09:00 文档 编辑调度规格', '09:05 沟通 闲聊'],
  };
  assert.equal((await ai.matchScreenshotSummaries(input)).status, 'disabled');
  configure();
  fetcher = async () => completion({ matches: ['t1', null] });
  assert.deepEqual(await ai.matchScreenshotSummaries(input), {
    status: 'ok',
    matches: ['t1', null],
  });
  for (const matches of [['t1'], ['invented', null]]) {
    fetcher = async () => completion({ matches });
    assert.equal((await ai.matchScreenshotSummaries(input)).error, 'INVALID_RESULT');
  }
  assert.equal(
    (await ai.matchScreenshotSummaries({ ...input, summaries: [] })).error,
    'CONFIG',
  );
});
test('observation reports cite real records and need no task completion', async () => {
  configure();
  const input = { ...reviewInput(), mode: 'observe', maxSuggestions: 2 };
  input.sources = [
    {
      id: 'activity:1',
      day: '2026-11-06',
      kind: 'activity',
      text: '09:00–10:00 编辑标准作业时长模板',
      project: '智能维修',
      minutes: 60,
    },
  ];
  const draft = {
    intro: '主要在整理模板',
    focus: [{ text: '模板整理：编辑标准作业时长模板', sourceIds: ['activity:1'] }],
    outcomes: [{ text: '完成模板的多轮整理', sourceIds: ['activity:1'] }],
    suggestions: [{ text: '推动各品类提交', sourceIds: ['activity:1'] }],
  };
  fetcher = async () => completion(draft);
  const result = await ai.generateWorkReview(input);
  assert.equal(result.status, 'ok');
  assert.deepEqual(result.draft.outcomes, draft.outcomes);
  assert.equal(result.draft.suggestion.text, '推动各品类提交');
  assert.match(JSON.parse(requests.at(-1)[1].body).messages[0].content, /工作观察报告/);
  fetcher = async () =>
    completion({ ...draft, outcomes: [{ text: '编造', sourceIds: ['made-up'] }] });
  assert.equal((await ai.generateWorkReview(input)).error, 'INVALID_RESULT');
  assert.equal((await ai.generateWorkReview({ ...input, mode: 'x' })).error, 'CONFIG');
});
