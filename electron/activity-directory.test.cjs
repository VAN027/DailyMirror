const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
require('ts-node').register({
  transpileOnly: true,
  preferTsExts: true,
  compilerOptions: { target: 'es2022' },
});
const {
  ACTIVITY_DIRECTORY_NAME,
  activityDirectoryTarget,
  assertActivityDirectory,
  copyActivityDirectory,
  clearActivityDirectory,
} = require('./activitywatch/data-directory.ts');

const fixture = () => {
  const root = fs.mkdtempSync(path.resolve('.tmp/activity-directory-test-'));
  const source = path.join(root, ACTIVITY_DIRECTORY_NAME);
  const parent = path.join(root, 'custom folder 中文');
  fs.mkdirSync(source);
  fs.mkdirSync(parent);
  fs.writeFileSync(path.join(source, 'records.db'), 'test records');
  fs.writeFileSync(path.join(parent, 'personal.txt'), 'keep');
  return {
    source,
    parent,
    cleanup: () => {
      assert.equal(path.dirname(root), path.resolve('.tmp'));
      assert.ok(path.basename(root).startsWith('activity-directory-test-'));
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
};
test('copies into a dedicated folder and clear preserves parent files and the original copy', async () => {
  const f = fixture();
  try {
    const target = activityDirectoryTarget(f.source, f.parent);
    await copyActivityDirectory(f.source, target);
    assertActivityDirectory(target, f.source);
    assert.equal(
      fs.readFileSync(path.join(target, 'records.db'), 'utf8'),
      'test records',
    );
    clearActivityDirectory(target, f.source);
    assert.equal(fs.existsSync(path.join(target, 'records.db')), false);
    assertActivityDirectory(target, f.source);
    assert.equal(
      fs.readFileSync(path.join(f.source, 'records.db'), 'utf8'),
      'test records',
    );
    assert.equal(fs.readFileSync(path.join(f.parent, 'personal.txt'), 'utf8'), 'keep');
  } finally {
    f.cleanup();
  }
});
test('refuses nested and occupied targets instead of merging or overwriting', () => {
  const f = fixture();
  try {
    assert.throws(
      () => activityDirectoryTarget(f.source, f.source),
      /ACTIVITY_DIRECTORY_OCCUPIED/,
    );
    const target = path.join(f.parent, ACTIVITY_DIRECTORY_NAME);
    fs.mkdirSync(target);
    fs.writeFileSync(path.join(target, 'unrelated.txt'), 'keep');
    assert.throws(
      () => activityDirectoryTarget(f.source, f.parent),
      /ACTIVITY_DIRECTORY_OCCUPIED/,
    );
    assert.throws(() => clearActivityDirectory(target, f.source), /ACTIVITY_PATH/);
    assert.equal(fs.readFileSync(path.join(target, 'unrelated.txt'), 'utf8'), 'keep');
    assert.throws(
      () =>
        assertActivityDirectory(
          path.join(f.parent, 'missing', ACTIVITY_DIRECTORY_NAME),
          f.source,
        ),
      /ACTIVITY_DIRECTORY_MISSING/,
    );
  } finally {
    f.cleanup();
  }
});
test('refuses links in the copied tree and leaves the original usable', async () => {
  const f = fixture();
  try {
    fs.symlinkSync(
      f.parent,
      path.join(f.source, 'linked'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await assert.rejects(
      copyActivityDirectory(f.source, path.join(f.parent, ACTIVITY_DIRECTORY_NAME)),
      /ACTIVITY_PATH/,
    );
    assert.equal(fs.readFileSync(path.join(f.parent, 'personal.txt'), 'utf8'), 'keep');
    assert.equal(
      fs.readFileSync(path.join(f.source, 'records.db'), 'utf8'),
      'test records',
    );
  } finally {
    f.cleanup();
  }
});
