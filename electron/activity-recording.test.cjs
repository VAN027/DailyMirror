const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
require('ts-node').register({
  transpileOnly: true,
  preferTsExts: true,
  compilerOptions: { target: 'es2022' },
});
const { activityTimeline } = require('./activitywatch/timeline.ts');
const {
  createActivityGateway,
  activityGatewayPort,
} = require('./activitywatch/gateway.ts');
const event = (id, start, seconds, data) => ({
  id,
  timestamp: new Date(start).toISOString(),
  duration: seconds,
  data,
});

test('live samples require successful storage; rejected writes do not look healthy', async () => {
  let fail = true;
  const samples = [];
  const upstream = http.createServer((_request, response) => {
    response.writeHead(fail ? 500 : 200, { 'Content-Type': 'application/json' });
    response.end('{}');
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const gateway = await createActivityGateway(
    `http://127.0.0.1:${upstream.address().port}`,
    [],
    (...args) => samples.push(args),
  );
  try {
    const post = () =>
      fetch(
        `http://127.0.0.1:${activityGatewayPort(gateway)}/api/0/buckets/aw-watcher-window_test/heartbeat?pulsetime=2`,
        {
          method: 'POST',
          body: JSON.stringify({
            timestamp: '2026-11-08T11:00:00Z',
            duration: 0,
            data: { app: 'et.exe', title: 'not retained' },
          }),
        },
      );
    await post();
    assert.equal(samples.length, 0);
    fail = false;
    await post();
    assert.deepEqual(samples, [['et.exe', Date.parse('2026-11-08T11:00:00Z'), false]]);
  } finally {
    gateway.closeAllConnections();
    upstream.closeAllConnections();
    await Promise.all([
      new Promise((resolve) => gateway.close(resolve)),
      new Promise((resolve) => upstream.close(resolve)),
    ]);
  }
});

test('timeline clips at day, AFK and pause boundaries without adding clocks', () => {
  const rows = activityTimeline(
    [event(1, 0, 60, { app: 'Excel.exe' })],
    [event(2, 20000, 20, { status: 'afk' })],
    [{ start: 30000, end: 45000 }],
    10000,
    50000,
  );
  assert.deepEqual(
    rows.map((r) => [r.start, r.end, r.afk]),
    [
      [10000, 20000, null],
      [20000, 30000, true],
      [45000, 50000, null],
    ],
  );
  assert.equal(
    rows.reduce((sum, row) => sum + row.end - row.start, 0),
    25000,
  );
});

test('month timeline handles reverse history without repeatedly scanning all AFK events', () => {
  const count = 10000;
  const windows = Array.from({ length: count }, (_, index) =>
    event(index, index * 60000, 60, { app: 'Excel.exe' }),
  ).reverse();
  const afk = windows.map((row) => ({ ...row, data: { status: 'not-afk' } }));
  const rows = activityTimeline(windows, afk, [], 0, count * 60000);
  assert.equal(rows.length, count);
  assert.ok(rows.every((row) => row.afk === false));
  assert.equal(
    rows.reduce((total, row) => total + row.end - row.start, 0),
    count * 60000,
  );
});

test('overlapping AFK evidence keeps the original event priority', () => {
  const rows = activityTimeline(
    [event(1, 0, 60, { app: 'Excel.exe' })],
    [event(2, 20000, 20, { status: 'afk' }), event(3, 0, 60, { status: 'not-afk' })],
    [],
    0,
    60000,
  );
  assert.deepEqual(
    rows.map((row) => row.afk),
    [false, true, false],
  );
});

test('gateway removes private content before storage and breaks excluded app merging', async () => {
  const calls = [];
  const upstream = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push({ url: req.url, body: JSON.parse(body) });
    res.setHeader('Content-Type', 'application/json');
    res.end('{}');
  });
  await new Promise((done) => upstream.listen(0, '127.0.0.1', done));
  const gateway = await createActivityGateway(
    `http://127.0.0.1:${upstream.address().port}`,
    ['secret.exe'],
  );
  try {
    const blocked = await fetch(
      `http://127.0.0.1:${activityGatewayPort(gateway)}/api/0/info`,
      { headers: { Origin: 'https://example.com' } },
    );
    assert.equal(blocked.status, 403);
    const post = async (app, extra = {}) =>
      fetch(
        `http://127.0.0.1:${activityGatewayPort(gateway)}/api/0/buckets/aw-watcher-window_PRIVATE-HOST/heartbeat?pulsetime=2`,
        {
          method: 'POST',
          body: JSON.stringify({
            timestamp: new Date().toISOString(),
            duration: 1,
            data: { app, title: 'PRIVATE TITLE', url: 'https://private/', ...extra },
          }),
        },
      );
    assert.equal((await post('C:\\Private\\Excel.exe')).status, 200);
    assert.equal((await post('SECRET.exe')).status, 200);
    assert.equal((await post('Excel.exe')).status, 200);
    assert.equal((await post('Excel.exe')).status, 200);
    assert.equal(calls.length, 3);
    assert.deepEqual(
      calls.map((c) => c.body.data),
      Array(3).fill({ app: 'Excel.exe', title: '' }),
    );
    assert.deepEqual(
      calls.map((c) => c.url),
      [
        '/api/0/buckets/dailymirror-window/heartbeat?pulsetime=0',
        '/api/0/buckets/dailymirror-window/heartbeat?pulsetime=0',
        '/api/0/buckets/dailymirror-window/heartbeat?pulsetime=2',
      ],
    );
    assert.ok(!JSON.stringify(calls).includes('PRIVATE'));
  } finally {
    gateway.closeAllConnections();
    upstream.closeAllConnections();
    await Promise.all([
      new Promise((done) => gateway.close(done)),
      new Promise((done) => upstream.close(done)),
    ]);
  }
});
