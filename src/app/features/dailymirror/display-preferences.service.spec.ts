import { DisplayPreferencesService, DM_DISPLAY_KEY } from './display-preferences.service';

describe('DailyMirror display preferences', () => {
  beforeEach(() => localStorage.removeItem(DM_DISPLAY_KEY));
  afterEach(() => localStorage.removeItem(DM_DISPLAY_KEY));

  it('pins the core pages, projects and tags; inbox and other pages stay in More', () => {
    const service = new DisplayPreferencesService();
    expect(service.isPinned('dm-quadrants')).toBeTrue();
    expect(service.isPinned('dm-calendar')).toBeTrue();
    expect(service.isPinned('dm-review')).toBeTrue();
    expect(service.isPinned('inbox-INBOX_PROJECT')).toBeFalse();
    expect(service.isPinned('projects')).toBeTrue();
    expect(service.isPinned('tags')).toBeTrue();
    expect(service.isPinned('scheduled-list')).toBeFalse();
    expect(service.isPinned('timeline')).toBeFalse();
  });
  it('persists hidden pages, calendar view and completed visibility across instances', () => {
    const service = new DisplayPreferencesService();
    service.pin('dm-calendar', false);
    service.update({ calendarView: 'week', hideCompleted: false });
    const restored = new DisplayPreferencesService();
    expect(restored.isPinned('dm-calendar')).toBeFalse();
    expect(restored.preferences().calendarView).toBe('week');
    expect(restored.preferences().hideCompleted).toBeFalse();
  });
  it('preserves an explicit choice to hide review across reloads', () => {
    const service = new DisplayPreferencesService();
    service.pin('dm-review', false);
    expect(new DisplayPreferencesService().isPinned('dm-review')).toBeFalse();
  });
  it('persists app labels without changing navigation or other preferences', () => {
    const service = new DisplayPreferencesService();
    service.update({
      calendarView: 'week',
      appAliases: { ['msedge.exe']: '工作浏览器' },
    });
    const restored = new DisplayPreferencesService();
    expect(restored.preferences().appAliases?.['msedge.exe']).toBe('工作浏览器');
    expect(restored.preferences().calendarView).toBe('week');
    expect(restored.isPinned('dm-calendar')).toBeTrue();
  });
  it('restores navigation without resetting other preferences', () => {
    const service = new DisplayPreferencesService();
    service.pin('dm-review', false);
    service.update({ calendarView: 'day', hideCompleted: false });
    service.resetNavigation();
    expect(service.isPinned('dm-review')).toBeTrue();
    expect(service.preferences().calendarView).toBe('day');
    expect(service.preferences().hideCompleted).toBeFalse();
  });
});
