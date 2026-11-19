// Explicit labels take precedence over generic executable metadata.
const labels: Record<string, string> = {
  ['msedge.exe']: 'Microsoft Edge',
  ['chrome.exe']: 'Google Chrome',
  ['firefox.exe']: 'Firefox',
  ['weixin.exe']: '微信',
  ['wechat.exe']: '微信',
  ['chatgpt.exe']: 'ChatGPT',
  ['dailymirror.exe']: 'DailyMirror',
  ['explorer.exe']: '文件资源管理器',
  ['powerpnt.exe']: 'PowerPoint',
  ['excel.exe']: 'Excel',
  ['winword.exe']: 'Word',
  ['code.exe']: 'Visual Studio Code',
  ['lghub.exe']: 'Logitech G HUB',
  ['foxmail.exe']: 'Foxmail',
  ['windowsterminal.exe']: 'Windows Terminal',
  ['clash-verge.exe']: 'Clash Verge',
};
export const activityAppLabel = (
  app: string,
  metadata: Record<string, string>,
  aliases: Record<string, string>,
): string => {
  for (const [values, key] of [
    [aliases, app.toLowerCase()],
    [labels, app.toLowerCase()],
    [metadata, app],
  ] as const) {
    if (
      Object.hasOwn(values, key) &&
      typeof values[key] === 'string' &&
      values[key].trim()
    )
      return values[key];
  }
  return app;
};

export const activityColorIndex = (app: string): number => {
  const fixed: Record<string, number> = {
    ['msedge.exe']: 0,
    ['weixin.exe']: 1,
    ['chatgpt.exe']: 2,
    ['dailymirror.exe']: 4,
    ['explorer.exe']: 3,
    ['lghub.exe']: 5,
  };
  const key = app.toLowerCase();
  if (Object.hasOwn(fixed, key)) return fixed[key];
  let hash = 0;
  for (const char of key) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return hash % 6;
};
