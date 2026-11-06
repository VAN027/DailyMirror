const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
process.env.TS_NODE_PREFER_TS_EXTS = 'true';
require('ts-node/register/transpile-only');
const load = Module._load;
const handlers = new Map();
const contents = { mainFrame: {} };
Module._load = function (name, parent, ...rest) {
  if (name === 'electron')
    return {
      app: { isPackaged: false },
      ipcMain: { handle: (key, fn) => handlers.set(key, fn) },
    };
  if (name === './main-window' && parent.filename.endsWith('voice-recognition.ts'))
    return { getWin: () => ({ webContents: contents }) };
  return load.call(this, name, parent, ...rest);
};
const { transcribeVoice, initVoiceRecognitionIpc } = require('./voice-recognition.ts');
Module._load = load;
test('rejects malformed and oversized PCM without launching recognition', async () => {
  for (const samples of [
    null,
    [],
    [NaN],
    [Infinity],
    [0.5],
    [32768],
    [-32769],
    ['1'],
    new Array(480001).fill(0),
  ]) {
    assert.deepEqual(await transcribeVoice(samples), { error: 'AUDIO' });
  }
});
test('IPC only accepts the main window main frame', () => {
  initVoiceRecognitionIpc();
  const handler = handlers.get('TRANSCRIBE_VOICE');
  assert.throws(
    () => handler({ sender: {}, senderFrame: {} }, [0]),
    /Invalid voice sender/,
  );
  assert.throws(
    () => handler({ sender: contents, senderFrame: {} }, [0]),
    /Invalid voice sender/,
  );
});
test('missing local environment returns a setup error', async () => {
  const old = process.env.DAILYMIRROR_VOICE_PYTHON;
  process.env.DAILYMIRROR_VOICE_PYTHON = 'missing-voice-python.exe';
  try {
    assert.deepEqual(await transcribeVoice([0]), { error: 'SETUP' });
  } finally {
    if (old === undefined) delete process.env.DAILYMIRROR_VOICE_PYTHON;
    else process.env.DAILYMIRROR_VOICE_PYTHON = old;
  }
});
