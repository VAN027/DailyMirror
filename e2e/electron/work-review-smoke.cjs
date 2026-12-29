// Isolated native UI check; AI replies are local fixtures, never a live provider.
const { _electron, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const profile = fs.mkdtempSync(path.join(root, '.tmp/work-review-ui-'));
const images = path.resolve(root, '../documents/images');
let desktop;
(async () => {
  try {
    const env = { ...process.env, NODE_ENV: 'PROD', SP_FORCE_LOCAL_REST_API: '0' };
    delete env.ELECTRON_RUN_AS_NODE;
    desktop = await _electron.launch({
      executablePath: path.join(root, 'node_modules/electron/dist/electron.exe'),
      args: [root, `--user-data-dir=${profile}`],
      env,
      timeout: 60000,
    });
    await desktop.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('AI_WORK_REVIEW');
      ipcMain.handle('AI_WORK_REVIEW', (_event, request) => {
        const completed = request.sources.filter((source) => source.kind === 'completed');
        return {
          status: 'ok',
          draft: {
            intro: '今日完成培训材料整理，维修案例仍在推进。',
            focus: [],
            outcomes: completed.map((source) => ({
              text: source.text,
              sourceIds: [source.id],
            })),
            completed: completed.map((source) => ({
              text: source.text,
              sourceIds: [source.id],
            })),
            progress: request.sources
              .filter((source) => source.kind === 'progress')
              .map((source) => ({ text: source.text, sourceIds: [source.id] })),
            pending: [],
            suggestion: {
              text: '安排30分钟筛选维修案例',
              sourceIds: [request.sources[0].id],
            },
          },
        };
      });
    });
    const page = await desktop.firstWindow();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1514, height: 1100 });
    await page.waitForSelector('.tour-addBtn', { timeout: 60000 });
    await page.evaluate(() => {
      location.hash = '#/tag/TODAY/daily-summary';
    });
    await expect(page.locator('dm-work-review .review-sheet')).toBeVisible({
      timeout: 30000,
    });
    await page.evaluate(async () => {
      const component = window.ng.getComponent(document.querySelector('dm-work-review'));
      await component._translate.use('zh').toPromise();
      const day = component.today();
      component._tasks.add(
        '输出显示器机芯培训课件（测试）',
        false,
        { isDone: true, doneOn: Date.now(), dueDay: day },
        true,
        true,
      );
      component._tasks.add(
        '维修案例整理（测试）',
        false,
        { dueDay: day, timeSpentOnDay: { [day]: 4800000 }, timeSpent: 4800000 },
        true,
        true,
      );
      await new Promise((resolve) => setTimeout(resolve, 200));
      await component.load();
    });
    const review = page.locator('dm-work-review');
    await expect(review).toContainText('输出显示器机芯培训课件（测试）');
    await review.getByRole('button', { name: '生成报告', exact: true }).click();
    await page.locator('[e2e="confirmBtn"]').click();
    const panel = page.locator('.report-panel');
    await expect(panel).toContainText('工作日报');
    await expect(panel).toContainText('今日完成培训材料整理，维修案例仍在推进。');
    await panel.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(review).toContainText('今日完成培训材料整理，维修案例仍在推进。');
    await review.getByRole('button', { name: '保存回顾', exact: true }).click();
    await expect(review).toContainText('回顾已保存并确认');
    fs.mkdirSync(images, { recursive: true });
    await page.screenshot({
      path: path.join(images, 'dailymirror-work-review-day-2026-11-07.png'),
      fullPage: true,
    });
    await review.getByRole('button', { name: '补充一下', exact: true }).click();
    await review
      .getByRole('textbox', { name: '做了什么？处理到哪一步？', exact: true })
      .fill('协助同事排查客户设备问题，等待更换配件。（测试记录）');
    await page.screenshot({
      path: path.join(images, 'dailymirror-work-review-note-2026-11-07.png'),
      fullPage: true,
    });
    await review.getByRole('button', { name: '保存这条记录', exact: true }).click();
    await expect(review).toContainText('等待更换配件');
    console.log('Review location before reload:', page.url());
    await page.reload();
    await expect(page.locator('dm-work-review')).toContainText('等待更换配件', {
      timeout: 30000,
    });
    await page.getByRole('radio', { name: '本周', exact: true }).click();
    await expect(page.locator('dm-work-review h1')).toContainText('这一周');
    await page
      .locator('dm-work-review')
      .getByRole('button', { name: '生成报告', exact: true })
      .click();
    await page.locator('[e2e="confirmBtn"]').click();
    await expect(panel).toContainText('工作周报');
    await expect(panel).toContainText('安排30分钟筛选维修案例');
    await page.screenshot({
      path: path.join(images, 'dailymirror-work-review-week-2026-11-07.png'),
      fullPage: true,
    });
    await panel.getByRole('button', { name: '关闭', exact: true }).click();
    await page.getByRole('tab', { name: '活动概览', exact: true }).click();
    await expect(page.locator('dm-activity-timeline')).toBeVisible();
    const original = page.getByRole('combobox', { name: '原有复盘', exact: true });
    await original.click();
    await page.getByRole('option', { name: '检查', exact: true }).click();
    await expect(page.locator('.done-headline')).toBeVisible();
    await original.click();
    await page.getByRole('option', { name: '计划', exact: true }).click();
    await expect(page.locator('plan-tasks-tomorrow')).toBeVisible();
    await page.getByRole('tab', { name: '回顾', exact: true }).click();
    await page.setViewportSize({ width: 800, height: 1100 });
    assert.ok(
      await page
        .locator('dm-work-review')
        .evaluate((element) => element.scrollWidth <= element.clientWidth + 2),
    );
    assert.deepEqual(errors, []);
    console.log(
      'Native daily/week review, AI fixture, inline supplement, reload persistence, activity/legacy steps and narrow layout passed.',
    );
  } finally {
    if (desktop) await desktop.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
