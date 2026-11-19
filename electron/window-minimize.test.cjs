const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, 'main-window.ts'), 'utf8');
const handler = source.slice(
  source.indexOf('const appMinimizeHandler ='),
  source.indexOf('const upsertKeyValue ='),
);

for (const platform of ['win32', 'linux']) {
  for (const tray of [false, true]) {
    test(`${platform}: minimize with tray=${tray}`, () => {
      let listener;
      const calls = [];
      vm.runInNewContext(ts.transpile(handler) + '\nappMinimizeHandler({});', {
        process: { platform },
        getIsQuiting: () => false,
        getIsMinimizeToTray: () => tray,
        ensureIndicator: () => true,
        IS_MAC: false,
        mainWin: {
          on: (_, callback) => {
            listener = callback;
          },
          hide: () => calls.push('hide'),
        },
        showTaskWidget: () => calls.push('widget'),
      });
      listener({ preventDefault: () => calls.push('prevent') });
      assert.deepEqual(
        calls,
        platform === 'linux' && tray ? ['prevent', 'hide', 'widget'] : ['widget'],
      );
    });
  }
}
