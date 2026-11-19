import { execFile } from 'node:child_process';
import { join } from 'node:path';

const validApp = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= 200 &&
  !/[\\/\x00-\x1f]/.test(value);
export const parseAppNames = (text: string): Record<string, string> => {
  const result: Record<string, string> = {};
  const rows: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (!Array.isArray(rows)) return result;
  const ambiguous = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const { app, name } = row as Record<string, unknown>;
    if (
      !validApp(app) ||
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 200 ||
      /[\\/\x00-\x1f]/.test(name)
    )
      continue;
    const key = app.toLowerCase();
    if (
      [
        'electron.exe',
        'applicationframehost.exe',
        'rundll32.exe',
        '__proto__',
        'constructor',
        'prototype',
      ].includes(key)
    )
      continue;
    if (result[key] && result[key] !== name.trim()) ambiguous.add(key);
    result[key] = name.trim();
  }
  for (const key of ambiguous) delete result[key];
  return result;
};

let cached: Record<string, string> = {};
let expires = 0;
let pending: Promise<void> | undefined;
export const getAppNames = async (apps: unknown): Promise<Record<string, string>> => {
  if (!Array.isArray(apps) || apps.length > 500 || !apps.every(validApp))
    throw new Error('ACTIVITY_APP_NAMES');
  if (!apps.length) return {};
  if (process.platform !== 'win32') return {};
  if (Date.now() >= expires && !pending) {
    pending = new Promise<void>((resolve) => {
      // Read only file version labels; never output executable paths or window titles.
      const script = `[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);
$rows=@(Get-Process | ForEach-Object { try { $v=$_.MainModule.FileVersionInfo;
$n=$v.FileDescription;
if (!$n) { $n=$v.ProductName };
if ($n) { @{app=($_.ProcessName+'.exe');name=$n} } } catch {} });
ConvertTo-Json -InputObject $rows -Compress`;
      execFile(
        join(
          process.env.SystemRoot || 'C:\\Windows',
          'System32/WindowsPowerShell/v1.0/powershell.exe',
        ),
        ['-NoProfile', '-NonInteractive', '-Command', script],
        { windowsHide: true, timeout: 5000, maxBuffer: 262144, encoding: 'utf8' },
        (error, stdout) => {
          try {
            if (!error) cached = parseAppNames(stdout);
          } catch {
            /* Keep the last known labels when metadata is unavailable. */
          }
          expires = Date.now() + 300000;
          resolve();
        },
      );
    }).finally(() => {
      pending = undefined;
    });
  }
  await pending;
  return Object.fromEntries(
    apps
      .filter((name) => Object.hasOwn(cached, name.toLowerCase()))
      .map((name) => [name, cached[name.toLowerCase()]]),
  );
};
