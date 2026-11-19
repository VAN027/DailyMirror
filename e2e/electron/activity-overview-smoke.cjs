// Isolated packaged UI fixture; sample activity never enters the user's profile.
const { _electron, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const cp = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const profile = fs.mkdtempSync(path.join(root, '.tmp/activity-overview-ui-'));
const fromSource = process.env.DM_ACTIVITY_TEST_SOURCE === '1';
const executable =
  (fromSource && path.join(root, 'node_modules/electron/dist/electron.exe')) ||
  process.env.DM_ACTIVITY_TEST_EXE ||
  path.resolve(
    root,
    '../releases/activity-overview-preview/win-unpacked/DailyMirror.exe',
  );
const activityRoot = path.join(profile, 'activity-recording-data');
let desktop;
let server;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const date = new Date();
date.setDate(date.getDate() - 1);
const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const at = (offset, hour, minute = 0) =>
  new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + offset,
    hour,
    minute,
  ).getTime();
const event = (start, minutes, data) => ({
  timestamp: new Date(start).toISOString(),
  duration: minutes * 60,
  data,
});
(async () => {
  try {
    const port = await new Promise((resolve) => {
      const probe = net.createServer();
      probe.listen(0, '127.0.0.1', () => {
        const selected = probe.address().port;
        probe.close(() => resolve(selected));
      });
    });
    server = cp.spawn(
      fromSource
        ? path.join(root, 'build/activitywatch-runtime/aw-runtime/aw-runtime.exe')
        : path.join(
            path.dirname(executable),
            'resources/activitywatch/aw-runtime/aw-runtime.exe',
          ),
      ['server', '--host', '127.0.0.1', '--port', String(port)],
      {
        env: { ...process.env, DAILYMIRROR_ACTIVITY_ROOT: activityRoot },
        windowsHide: true,
        stdio: ['pipe', 'ignore', 'ignore'],
      },
    );
    server.stdin.end();
    const api = async (route, value) => {
      const response = await fetch(
        `http://127.0.0.1:${port}/api/0/${route}`,
        value
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(value),
            }
          : undefined,
      );
      assert.ok(response.ok, `fixture API ${route}: ${response.status}`);
      return response.json();
    };
    for (let attempt = 0; ; attempt++) {
      try {
        await api('info');
        break;
      } catch (error) {
        if (attempt === 100 || server.exitCode !== null) throw error;
        await sleep(200);
      }
    }
    for (const [kind, type] of [
      ['window', 'currentwindow'],
      ['afk', 'afkstatus'],
    ])
      await api(`buckets/dailymirror-${kind}`, {
        type,
        client: 'dailymirror-ui-fixture',
        hostname: 'isolated-test',
      });
    await api('buckets/dailymirror-window/events', [
      event(at(0, 8, 30), 140, { app: 'EXCEL.EXE', title: '' }),
      event(at(0, 11), 110, { app: 'chrome.exe', title: '' }),
      event(at(0, 14), 90, { app: 'Code.exe', title: '' }),
      event(at(0, 16), 60, { app: 'WeChat.exe', title: '' }),
      event(at(-5, 9), 60, { app: 'EXCEL.EXE', title: '' }),
      event(at(-20, 9), 120, { app: 'Code.exe', title: '' }),
    ]);
    await api('buckets/dailymirror-afk/events', [
      event(at(0, 8, 30), 120, { status: 'not-afk' }),
      event(at(0, 10, 30), 20, { status: 'afk' }),
      event(at(0, 11), 60, { status: 'not-afk' }),
      event(at(0, 12), 50, { status: 'afk' }),
      event(at(0, 14), 90, { status: 'not-afk' }),
      event(at(0, 16), 40, { status: 'not-afk' }),
      event(at(-5, 9), 60, { status: 'not-afk' }),
      event(at(-20, 9), 120, { status: 'not-afk' }),
    ]);
    server.kill();
    await new Promise((resolve) => server.once('exit', resolve));
    server = undefined;
    fs.writeFileSync(
      path.join(profile, 'activity-recording.json'),
      JSON.stringify({
        enabled: false,
        paused: false,
        excludedApps: [],
        annotations: {},
        gaps: [],
      }),
    );
    const env = { ...process.env, NODE_ENV: 'PROD', SP_FORCE_LOCAL_REST_API: '0' };
    delete env.ELECTRON_RUN_AS_NODE;
    desktop = await _electron.launch({
      executablePath: executable,
      args: [...(fromSource ? [root] : []), `--user-data-dir=${profile}`],
      env,
      timeout: 60000,
    });
    const page = await desktop.firstWindow();
    await page.setViewportSize({ width: 1514, height: 1100 });
    await page.waitForSelector('.tour-addBtn', { timeout: 60000 });
    await page.evaluate((day) => {
      location.hash = `#/tag/TODAY/daily-summary/${day}`;
    }, day);
    await page.getByRole('tab', { name: '活动概览', exact: true }).click();
    const overview = page.locator('dm-activity-timeline');
    await expect(overview.locator('.activity-app')).toHaveCount(4, { timeout: 30000 });
    const hint = page.getByRole('button', { name: '关闭提示', exact: true });
    if (await hint.isVisible()) await hint.click();
    await expect(page.locator('page-title')).toContainText('复盘');
    const controls = await page.locator('.review-toolbar').evaluate((element) => {
      const date = element.querySelector('.review-date').getBoundingClientRect();
      const range = element
        .querySelector('mat-button-toggle-group')
        .getBoundingClientRect();
      const header = document.querySelector('main-header').getBoundingClientRect();
      return {
        height: element.getBoundingClientRect().height,
        dateWidth: date.width,
        dateTop: date.top,
        rangeTop: range.top,
        rangeHeight: range.height,
        headerBottom: header.bottom,
      };
    });
    assert.ok(controls.height <= 44, JSON.stringify(controls));
    assert.ok(controls.dateWidth <= 280, JSON.stringify(controls));
    assert.ok(controls.rangeHeight <= 42, JSON.stringify(controls));
    assert.ok(
      Math.abs(controls.dateTop - controls.rangeTop) <= 3,
      JSON.stringify(controls),
    );
    assert.ok(controls.dateTop - controls.headerBottom <= 16, JSON.stringify(controls));
    const pickerErrors = [];
    const onPickerError = (error) => pickerErrors.push(error.message);
    page.on('pageerror', onPickerError);
    await page.getByLabel('复盘日期', { exact: true }).click();
    await page.keyboard.press('Escape');
    page.off('pageerror', onPickerError);
    assert.deepEqual(pickerErrors, []);
    await expect(overview.locator('.activity-metrics strong')).toHaveText([
      '6小时40分钟',
      '5小时10分钟',
      '1小时10分钟',
      '0分钟',
    ]);
    await expect(overview).toContainText('当前识别：');
    const audit = overview
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: '核对一个时段', exact: true }) });
    await audit.getByLabel('开始时间', { exact: true }).fill('08:30');
    await audit.getByLabel('结束时间', { exact: true }).fill('10:30');
    await expect(audit).toContainText('2h');
    await expect(audit).toContainText('EXCEL.EXE');
    await expect(overview.locator('.activity-caption')).toContainText('20分钟');
    const appList = overview.locator('.activity-app');
    await expect(appList).toContainText([
      'Excel',
      'Google Chrome',
      'Visual Studio Code',
      '微信',
    ]);
    await appList.getByRole('button', { name: 'Excel', exact: true }).click();
    await page.locator('dialog-prompt input').fill('工作表格');
    await page
      .locator('dialog-prompt')
      .getByRole('button', { name: '保存', exact: true })
      .click();
    await expect(
      appList.getByRole('button', { name: '工作表格', exact: true }),
    ).toBeVisible();
    await expect(overview.locator('.activity-legend')).toContainText('工作表格');
    await expect(overview.locator('.activity-entry')).toContainText('EXCEL.EXE');
    await expect(overview.locator('canvas')).toBeVisible();
    await expect(
      page.getByRole('tab', { name: '活动概览', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
    await overview.locator('.activity-segment').first().focus();
    await overview.locator('.activity-segment').first().press('ArrowRight');
    await expect(overview.locator('.activity-segment').nth(1)).toBeFocused();
    await overview
      .getByRole('button', { name: '关联任务／补充说明', exact: true })
      .click();
    await overview.locator('textarea').fill('独立样例：整理售后数据');
    await overview.getByRole('button', { name: '保存', exact: true }).click();
    await expect(overview.locator('.activity-note')).toHaveText('独立样例：整理售后数据');
    await page.getByRole('radio', { name: '近7天', exact: true }).click();
    await expect(overview.locator('.activity-metrics strong').first()).toHaveText(
      '7小时40分钟',
    );
    await expect(
      overview.locator('h3').filter({ hasText: '每日应用分布' }),
    ).toBeVisible();
    await expect(overview.locator('.activity-segment')).toHaveCount(7);
    await page.getByRole('radio', { name: '近30天', exact: true }).click();
    await expect(overview.locator('.activity-metrics strong').first()).toHaveText(
      '9小时40分钟',
    );
    await page.getByRole('radio', { name: '当天', exact: true }).click();
    await expect(overview.locator('.activity-metrics strong').first()).toHaveText(
      '6小时40分钟',
    );
    await page.getByText('更多', { exact: true }).click();
    await page.screenshot({
      path: path.join(root, '.tmp/activity-overview-desktop.png'),
      fullPage: true,
      animations: 'disabled',
    });
    await page.getByRole('button', { name: '前一天', exact: true }).click();
    await expect(page.locator('.review-date input')).not.toHaveValue(day);
    await expect(overview).toContainText('没有活动记录');
    await page.getByRole('button', { name: '后一天', exact: true }).click();
    await expect(page.locator('.review-date input')).toHaveValue(day);
    await expect(overview.locator('.activity-app')).toHaveCount(4);
    await page.getByRole('combobox', { name: '原有复盘', exact: true }).click();
    await page.getByRole('option', { name: '检查', exact: true }).click();
    await expect(page.locator('.daily-summary-summary')).toBeVisible();
    await page.getByRole('combobox', { name: '原有复盘', exact: true }).click();
    await page.getByRole('option', { name: '评估', exact: true }).click();
    await expect(page.locator('evaluation-sheet')).toBeVisible();
    await page.getByRole('link', { name: '历史记录', exact: true }).click();
    await expect(page).toHaveURL(/\/tag\/TODAY\/history$/);
    await page.evaluate(() => {
      location.hash = '#/tag/TODAY/daily-summary';
    });
    await expect(page.locator('daily-summary')).toHaveCount(1);
    await page.getByRole('combobox', { name: '原有复盘', exact: true }).click();
    await expect(page.getByRole('option', { name: '计划', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('daily-summary')).toHaveCount(1);
    await page.evaluate((day) => {
      location.hash = `#/tag/TODAY/daily-summary/${day}`;
    }, day);
    await expect(page.locator('daily-summary')).toHaveCount(1);
    await expect(page.locator('.review-date input')).toHaveValue(day);
    await expect(page.locator('daily-summary')).toHaveCount(1);
    await page.getByRole('tab', { name: '活动概览', exact: true }).click();
    await page.setViewportSize({ width: 800, height: 1100 });
    await expect
      .poll(() =>
        overview.evaluate((element) => element.scrollWidth <= element.clientWidth + 2),
      )
      .toBe(true);
    await page.screenshot({
      path: path.join(root, '.tmp/activity-overview-narrow.png'),
      animations: 'disabled',
    });
    await page.setViewportSize({ width: 1514, height: 1100 });
    await page.getByRole('link', { name: '记录设置', exact: true }).click();
    await expect(
      page.getByRole('tab', { name: '时间与追踪', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.activity-section')).toBeVisible();
    await page.getByText('定时截图', { exact: true }).click();
    const capture = page.locator('dm-activity-settings');
    await expect(capture.getByLabel('截图间隔（秒）', { exact: true })).toHaveValue(
      '300',
    );
    await capture.getByLabel('截图间隔（秒）', { exact: true }).fill('60');
    const capturePanel = page
      .locator('collapsible')
      .filter({ has: page.getByLabel('截图间隔（秒）', { exact: true }) })
      .last();
    await capturePanel.getByRole('button', { name: '保存', exact: true }).click();
    const captureState = await page.evaluate(() =>
      window.ea.activityRecording.getState(),
    );
    assert.equal(captureState.screenshots.enabled, false);
    assert.equal(captureState.screenshots.intervalSeconds, 60);
    assert.ok(
      !fs.existsSync(captureState.screenshots.path),
      'No real screen should be captured in this UI test',
    );
    console.log(
      JSON.stringify({
        packagedDesktop: true,
        fixtureOnly: true,
        rangeDay7And30: true,
        realChart: true,
        keyboardAndNotes: true,
        originalReview: true,
        dateNavigation: true,
        settingsLink: true,
        screenshots: true,
      }),
    );
  } finally {
    if (desktop) await desktop.close();
    if (server && server.exitCode === null) server.kill();
    assert.equal(path.dirname(profile), path.join(root, '.tmp'));
    assert.ok(path.basename(profile).startsWith('activity-overview-ui-'));
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
