const { _electron, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-ai-smoke-'));
assert.equal(path.dirname(profile), path.resolve(os.tmpdir()));
const wav = path.join(profile, 'test.wav');
const wrapper = path.join(profile, 'bootstrap.cjs');
fs.writeFileSync(
  wrapper,
  `const {app}=require('electron');app.setPath('userData',${JSON.stringify(profile)});require(${JSON.stringify(path.join(root, 'electron/main.js'))});`,
);
let app;
let mode = 'ok';
let modelCalls = 0;
let testCalls = 0;
const timers = new Set();
const server = http.createServer((req, res) => {
  let text = '';
  req.on('data', (d) => (text += d));
  req.on('end', () => {
    assert.equal(req.url, '/v1/chat/completions');
    assert.equal(req.headers.authorization, 'Bearer local-test-key');
    const body = JSON.parse(text);
    assert.equal(body.model, 'mock-model');
    assert.equal(body.tools, undefined);
    const isTest = body.messages[0].content === 'Reply with OK only.';
    if (isTest) testCalls++;
    else modelCalls++;
    const respond = () => {
      if (res.destroyed) return;
      if (mode === 'error' && !isTest) {
        res.writeHead(503);
        res.end('unavailable');
        return;
      }
      const today = body.messages[0].content.match(/\d{4}-\d{2}-\d{2}/)?.[0];
      const value = isTest
        ? 'OK'
        : JSON.stringify({
            title: '吃饭',
            date: today,
            time: '19:00',
            remind: true,
            needsTimeConfirmation: false,
          });
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: value } }] }));
    };
    if (mode === 'slow' && !isTest) {
      const timer = setTimeout(() => {
        timers.delete(timer);
        respond();
      }, 900);
      timers.add(timer);
    } else respond();
  });
});
(async () => {
  try {
    execFileSync('powershell.exe', [
      '-NoProfile',
      '-Command',
      `Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SetOutputToWaveFile('${wav.replace(/'/g, "''")}'); $s.Speak('At seven in the evening remind me to eat dinner.'); $s.Dispose()`,
    ]);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/v1`;
    const env = { ...process.env, NODE_ENV: 'PROD', SP_FORCE_LOCAL_REST_API: '0' };
    delete env.ELECTRON_RUN_AS_NODE;
    app = await _electron.launch({
      executablePath: path.join(root, 'node_modules/electron/dist/electron.exe'),
      args: [
        wrapper,
        `--user-data-dir=${profile}`,
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-audio-capture=${wav}`,
      ],
      env,
      timeout: 60000,
    });
    const page = await app.firstWindow();
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.waitForSelector('.tour-addBtn', { timeout: 60000 });
    await page.getByText('设置', { exact: true }).click();
    const section = page.locator('.ai-section');
    await expect(section).toBeVisible();
    assert.equal(
      await section.evaluate(
        (el) =>
          !!(
            el.compareDocumentPosition(document.querySelector('.section-misc')) &
            Node.DOCUMENT_POSITION_FOLLOWING
          ),
      ),
      true,
    );
    await section.locator('.collapsible-header').click();
    await section.getByLabel('接口地址', { exact: true }).fill(url);
    await section.getByLabel('模型名称', { exact: true }).fill('mock-model');
    await section.getByLabel('API Key', { exact: true }).fill('local-test-key');
    await section.getByRole('button', { name: '测试连接', exact: true }).click();
    await expect(section.getByText('连接成功', { exact: true })).toBeVisible({
      timeout: 15000,
    });
    assert.equal(testCalls, 1);
    await section.getByRole('switch').click();
    await expect
      .poll(async () =>
        page.evaluate(async () => (await window.ea.getAiSettings()).enabled),
      )
      .toBe(true);
    assert.equal(
      await page.evaluate(async () => 'apiKey' in (await window.ea.getAiSettings())),
      false,
    );
    assert.equal(
      fs
        .readFileSync(path.join(profile, 'ai-settings.encrypted'), 'utf8')
        .includes('local-test-key'),
      false,
    );
    await section.screenshot({ path: path.join(root, '.tmp/ai-settings-desktop.png') });
    await page.getByText('今天', { exact: true }).first().click();
    await page.locator('.tour-addBtn').click();
    const bar = page.locator('add-task-bar');
    const input = bar.locator('textarea.main-input');
    const record = async () => {
      const mic = bar.locator('voice-task-button button').first();
      if (await bar.locator('voice-task-review').count())
        await bar.getByRole('button', { name: '重新录音', exact: true }).click();
      else await mic.click();
      await expect(mic).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(4000);
      await mic.click();
    };
    const initialCount = await page.locator('task').count();
    await record();
    await expect(input).toHaveValue('吃饭', { timeout: 45000 });
    assert.equal(await page.locator('task').count(), initialCount);
    await bar.getByText('查看识别原文', { exact: true }).click();
    await expect(bar).toContainText(/dinner/i);
    await bar.screenshot({ path: path.join(root, '.tmp/ai-voice-draft-desktop.png') });
    await bar.locator('voice-task-review footer button').last().click();
    await expect(page.locator('task').filter({ hasText: '吃饭' })).toHaveCount(1);
    mode = 'error';
    await record();
    const retry = bar.getByRole('button', { name: '重新整理', exact: true });
    await expect(retry).toBeVisible({ timeout: 45000 });
    await expect(input).not.toHaveValue('');
    mode = 'ok';
    await retry.click();
    await expect(input).toHaveValue('吃饭', { timeout: 15000 });
    await bar.locator('voice-task-review textarea').fill('');
    mode = 'slow';
    await record();
    await expect(bar.getByText('正在整理任务…', { exact: true })).toBeVisible({
      timeout: 45000,
    });
    await bar
      .locator('voice-task-review')
      .getByRole('button', { name: '取消', exact: true })
      .click();
    await page.waitForTimeout(1200);
    assert.equal(await page.locator('task').filter({ hasText: '吃饭' }).count(), 1);
    assert.ok(modelCalls >= 4);
    console.log(
      'PASS: OS-encrypted settings, connection test, real ASR to mock AI to reviewed task, raw text, failure fallback, retry without duplication, cancellation',
    );
  } finally {
    if (app) await app.close();
    for (const timer of timers) clearTimeout(timer);
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await fs.promises.rm(profile, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
