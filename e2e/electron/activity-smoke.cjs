const { _electron, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const profile = fs.mkdtempSync(path.join(root, '.tmp/activity-ui-'));
const executable =
  process.env.DM_ACTIVITY_TEST_EXE ||
  path.join(root, '.tmp/activity-package/win-unpacked/DailyMirror.exe');
let desktop;
(async () => {
  try {
    const env = { ...process.env, NODE_ENV: 'PROD', SP_FORCE_LOCAL_REST_API: '0' };
    delete env.ELECTRON_RUN_AS_NODE;
    env.PATH = `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}`;
    desktop = await _electron.launch({
      executablePath: executable,
      args: [`--user-data-dir=${profile}`],
      env,
      timeout: 60000,
    });
    const page = await desktop.firstWindow();
    await page.setViewportSize({ width: 1440, height: 1100 });
    await page.waitForSelector('.tour-addBtn', { timeout: 60000 });
    const state = () => page.evaluate(() => window.ea.activityRecording.getState());
    assert.equal((await state()).enabled, false);
    assert.equal((await state()).available, true);
    assert.ok((await state()).dataPath.startsWith(profile));
    await page.getByText('设置', { exact: true }).click();
    const section = page.locator('.activity-section');
    await expect(section).toHaveCount(0);
    await page.getByRole('tab', { name: '时间与追踪', exact: true }).click();
    await expect(section).toBeVisible();
    await page.getByRole('tab', { name: '常规', exact: true }).click();
    await page.getByRole('combobox', { name: '搜索设置', exact: true }).fill('活动记录');
    const result = page.getByRole('option').filter({ hasText: '活动记录' }).first();
    await expect(result).toContainText('时间与追踪');
    await result.click();
    await expect(
      page.getByRole('tab', { name: '时间与追踪', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(section.getByRole('switch')).toBeVisible();
    await expect(section.locator('textarea')).toHaveCount(0);
    await expect(section.locator('.activity-data input')).toHaveCount(0);
    assert.ok(
      (await section.locator('mat-icon').allTextContents()).every(
        (icon) => icon.trim() === 'expand_more',
      ),
    );
    await page.waitForTimeout(500);
    await section.screenshot({
      path: path.join(root, '.tmp/activity-settings-off-desktop.png'),
    });
    const exclusions = section.locator('.activity-exclusions');
    await expect
      .poll(() =>
        exclusions
          .locator('.collapsible-expand-icon')
          .evaluate((el) => getComputedStyle(el).transform),
      )
      .toBe('none');
    await exclusions.locator('.collapsible-header').focus();
    await exclusions.locator('.collapsible-header').press('Enter');
    await exclusions.locator('textarea').fill('private-test.exe');
    await exclusions.getByRole('button', { name: '保存', exact: true }).click();
    await expect
      .poll(async () => (await state()).excludedApps)
      .toEqual(['private-test.exe']);
    await exclusions.locator('.collapsible-header').click();
    await section.getByRole('switch').click();
    await expect
      .poll(async () => (await state()).status, { timeout: 30000 })
      .toBe('recording');
    await expect(section.getByRole('switch')).toBeChecked();
    await expect
      .poll(
        async () =>
          page.evaluate(
            async () =>
              (await window.ea.activityRecording.getDay(Date.now() - 60000, Date.now()))
                .slices.length,
          ),
        { timeout: 30000 },
      )
      .toBeGreaterThan(0);
    const targetParent = path.join(profile, '选择的数据位置 中文');
    fs.mkdirSync(targetParent);
    fs.writeFileSync(path.join(targetParent, 'personal.txt'), 'keep');
    await desktop.evaluate(({ dialog }, selection) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selection] });
    }, targetParent);
    const dataPanel = section.locator('.activity-data');
    await dataPanel.locator('.collapsible-header').click();
    await dataPanel.getByRole('button', { name: '选择保存位置', exact: true }).click();
    await expect
      .poll(async () => (await state()).dataPath)
      .toBe(path.join(targetParent, 'activity-recording-data'));
    await expect.poll(async () => (await state()).status).toBe('paused');
    assert.equal(
      fs.readFileSync(path.join(targetParent, 'personal.txt'), 'utf8'),
      'keep',
    );
    await expect(dataPanel.locator('input')).toHaveValue(
      path.join(targetParent, 'activity-recording-data'),
    );
    await page.screenshot({
      path: path.join(root, '.tmp/activity-data-settings-desktop.png'),
      animations: 'disabled',
    });
    await dataPanel.locator('.collapsible-header').click();
    await section.screenshot({
      path: path.join(root, '.tmp/activity-settings-desktop.png'),
    });
    await page.evaluate(() => {
      location.hash = '#/tag/TODAY/daily-summary';
    });
    const timeline = page.locator('dm-activity-timeline');
    await expect(timeline).toBeVisible({ timeout: 15000 });
    await expect(timeline.locator('.activity-entry').first()).toBeVisible({
      timeout: 15000,
    });
    await page.waitForTimeout(1500);
    await timeline.screenshot({
      path: path.join(root, '.tmp/activity-timeline-desktop.png'),
    });
    assert.equal((await timeline.locator('.activity-entry').count()) > 0, true);
    const row = timeline.locator('.activity-entry').first();
    await row.getByRole('button', { name: '关联任务／补充说明', exact: true }).click();
    await row.locator('textarea').fill('独立测试：补充活动情境');
    await row.getByRole('button', { name: '保存', exact: true }).click();
    await expect(row.locator('.activity-note')).toHaveText('独立测试：补充活动情境');
    const saved = await state();
    await page.evaluate(
      (settings) => window.ea.activityRecording.saveSettings(settings),
      { enabled: true, paused: false, excludedApps: saved.excludedApps },
    );
    await desktop.close();
    desktop = await _electron.launch({
      executablePath: executable,
      args: [`--user-data-dir=${profile}`],
      env,
      timeout: 60000,
    });
    const reopened = await desktop.firstWindow();
    await reopened.waitForSelector('.tour-addBtn', { timeout: 60000 });
    await expect
      .poll(
        () =>
          reopened.evaluate(
            async () => (await window.ea.activityRecording.getState()).status,
          ),
        { timeout: 30000 },
      )
      .toBe('recording');
    assert.equal(
      (await reopened.evaluate(() => window.ea.activityRecording.getState())).dataPath,
      path.join(targetParent, 'activity-recording-data'),
    );
    console.log(
      JSON.stringify({
        packagedDesktop: true,
        settingsToggle: true,
        realTimeline: true,
        notesAndRestart: true,
        directorySelectionAndRestart: true,
        screenshots: true,
      }),
    );
  } finally {
    if (desktop) await desktop.close();
    assert.equal(path.dirname(profile), path.join(root, '.tmp'));
    assert.ok(path.basename(profile).startsWith('activity-ui-'));
    fs.rmSync(profile, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
