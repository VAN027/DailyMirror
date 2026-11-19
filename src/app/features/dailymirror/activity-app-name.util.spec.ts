import { activityAppLabel, activityColorIndex } from './activity-app-name.util';

describe('activity application labels', () => {
  it('prefers explicit labels, allows local corrections and retains unknown identities', () => {
    expect(activityAppLabel('MsEdge.exe', { ['MsEdge.exe']: 'Browser' }, {})).toBe(
      'Microsoft Edge',
    );
    expect(activityAppLabel('MsEdge.exe', {}, { ['msedge.exe']: '工作浏览器' })).toBe(
      '工作浏览器',
    );
    expect(activityAppLabel('unknown.exe', {}, {})).toBe('unknown.exe');
    expect(activityAppLabel('custom.exe', { ['custom.exe']: 'Custom App' }, {})).toBe(
      'Custom App',
    );
    expect(activityAppLabel('electron.exe', {}, {})).toBe('electron.exe');
    expect(activityAppLabel('constructor', {}, {})).toBe('constructor');
  });
  it('uses stable colors independently of rank, case or display name', () => {
    expect(activityColorIndex('MsEdge.exe')).toBe(activityColorIndex('msedge.exe'));
    expect(
      new Set(
        [
          'msedge.exe',
          'weixin.exe',
          'chatgpt.exe',
          'dailymirror.exe',
          'explorer.exe',
          'lghub.exe',
        ].map(activityColorIndex),
      ).size,
    ).toBe(6);
    expect(activityColorIndex('unknown.exe')).toBe(activityColorIndex('unknown.exe'));
  });
});
