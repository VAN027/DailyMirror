const test = require('node:test');
const assert = require('node:assert/strict');
require('ts-node').register({
  transpileOnly: true,
  preferTsExts: true,
  compilerOptions: { target: 'es2022' },
});
const { parseAppNames, getAppNames } = require('./activitywatch/app-names.ts');
test('accepts only names and discards paths, control characters and generic hosts', () => {
  const names = parseAppNames(
    JSON.stringify([
      { app: 'Custom.exe', name: 'Custom App', path: 'private-path' },
      { app: 'electron.exe', name: 'Some app' },
      { app: 'C:\\secret\\app.exe', name: 'No' },
      { app: 'invalid.exe', name: 'line\nfeed' },
      { app: 'constructor', name: 'No' },
    ]),
  );
  assert.deepEqual(names, { 'custom.exe': 'Custom App' });
  assert.ok(!JSON.stringify(names).includes('private-path'));
});
test('does not guess between different apps sharing an executable basename', () => {
  assert.deepEqual(
    parseAppNames(
      JSON.stringify([
        { app: 'same.exe', name: 'First' },
        { app: 'SAME.exe', name: 'Second' },
      ]),
    ),
    {},
  );
});
test('rejects invalid name lookup requests without starting a process', async () => {
  for (const input of [
    null,
    'node.exe',
    ['../app.exe'],
    Array(501).fill('app.exe'),
    ['bad\napp.exe'],
  ])
    await assert.rejects(getAppNames(input), /ACTIVITY_APP_NAMES/);
});
