import { app, ipcMain } from 'electron';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { IPC } from './shared-with-frontend/ipc-events.const';
import { getWin } from './main-window';
import { VoiceResult } from './shared-with-frontend/voice.model';

let busy = false;

export const transcribeVoice = async (samples: unknown): Promise<VoiceResult> => {
  if (
    !Array.isArray(samples) ||
    !samples.length ||
    samples.length > 480000 ||
    !samples.every(
      (n: unknown) => Number.isInteger(n) && Number(n) >= -32768 && Number(n) <= 32767,
    )
  )
    return { error: 'AUDIO' };
  if (busy) return { error: 'BUSY' };
  const python =
    process.env.DAILYMIRROR_VOICE_PYTHON ||
    'D:\\2.Project\\Personal_Evolution\\.venv\\Scripts\\python.exe';
  const model =
    process.env.DAILYMIRROR_VOICE_MODEL || 'D:\\Software\\Models\\SenseVoiceSmall-INT8';
  if (
    !existsSync(python) ||
    !existsSync(join(model, 'model.int8.onnx')) ||
    !existsSync(join(model, 'tokens.txt'))
  )
    return { error: 'SETUP' };
  busy = true;
  try {
    return await new Promise<VoiceResult>((resolve) => {
      const script = app.isPackaged
        ? join(process.resourcesPath, 'voice', 'transcribe.py')
        : join(__dirname, 'voice', 'transcribe.py');
      const child = spawn(python, ['-I', script, model], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      });
      let result = '';
      const timer = setTimeout(() => {
        child.kill();
        resolve({ error: 'RECOGNITION' });
      }, 90000);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk: string) => {
        result += chunk;
        if (result.length > 65536) child.kill();
      });
      child.stdin.on('error', () => undefined);
      child.on('error', () => {
        clearTimeout(timer);
        resolve({ error: 'SETUP' });
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        try {
          const parsed: unknown = JSON.parse(result);
          if (
            code === 0 &&
            typeof parsed === 'object' &&
            parsed !== null &&
            'text' in parsed &&
            typeof parsed.text === 'string'
          ) {
            resolve({ text: parsed.text.trim() });
          } else resolve({ error: 'RECOGNITION' });
        } catch {
          resolve({ error: 'RECOGNITION' });
        }
      });
      child.stdin.end(JSON.stringify(samples));
    });
  } finally {
    busy = false;
  }
};

export const initVoiceRecognitionIpc = (): void => {
  ipcMain.handle(IPC.TRANSCRIBE_VOICE, (event, samples: unknown) => {
    const contents = getWin()?.webContents;
    if (event.sender !== contents || event.senderFrame !== contents?.mainFrame) {
      throw new Error('Invalid voice sender');
    }
    return transcribeVoice(samples);
  });
};
