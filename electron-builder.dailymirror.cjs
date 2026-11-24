const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const base = yaml.load(
  fs.readFileSync(path.join(__dirname, 'electron-builder.yaml'), 'utf8'),
);

module.exports = {
  ...base,
  appId: 'com.dailymirror.desktop',
  productName: 'DailyMirror',
  directories: { ...base.directories, output: '../releases/windows' },
  files: [
    ...base.files,
    'LICENSE',
    '!electron/**/__pycache__/**',
    '!electron/**/*.test.cjs',
    '!electron/activity-native-smoke.cjs',
  ],
  beforePack: async (context) => {
    await require('./tools/beforePack.js')(context);
    if (context.electronPlatformName === 'win32') {
      const env = { ...process.env };
      delete env.PSModulePath;
      require('node:child_process').execFileSync(
        path.join(
          process.env.SystemRoot || 'C:\\Windows',
          'System32/WindowsPowerShell/v1.0/powershell.exe',
        ),
        [
          '-NoProfile',
          '-ExecutionPolicy',
          'Bypass',
          '-File',
          path.join(__dirname, 'tools/build-activitywatch.ps1'),
        ],
        { stdio: 'inherit', windowsHide: true, env },
      );
    }
  },
  extraResources: [
    ...(base.extraResources || []),
    { from: 'electron/voice', to: 'voice', filter: ['*.py'] },
    { from: 'build/activitywatch-runtime', to: 'activitywatch', filter: ['**/*'] },
    { from: 'electron/activitywatch/supervisor.ps1', to: 'activitywatch-supervisor.ps1' },
  ],
  extraMetadata: {
    name: 'dailymirror',
    productName: 'DailyMirror',
    author: { name: 'Kael Vex', email: '', url: '' },
  },
  // Keep the existing copyright field independent of the publisher/company name.
  copyright: base.copyright ?? `Copyright © ${new Date().getFullYear()} Johannes Millan`,
  win: {
    electronLanguages: ['zh-CN', 'zh-TW', 'en-US'],
    executableName: 'DailyMirror',
    icon: 'build/dailymirror.ico',
    extraResources: [...(base.win.extraResources || []), 'build/dailymirror.ico'],
    target: [
      { target: 'nsis', arch: ['x64'] },
      { target: 'portable', arch: ['x64'] },
    ],
    signAndEditExecutable: true,
  },
  nsis: {
    ...base.nsis,
    artifactName: 'DailyMirror-Setup-${version}-x64.${ext}',
    shortcutName: 'DailyMirror',
    uninstallDisplayName: 'DailyMirror',
  },
  portable: { artifactName: 'DailyMirror-Portable-${version}-x64.${ext}' },
};
