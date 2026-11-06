import { ActivityRecordingService } from './activity-recording.service';
import { ActivityRecordingState } from '../../../../electron/shared-with-frontend/activity-recording.model';

describe('ActivityRecordingService', () => {
  const initial: ActivityRecordingState = {
    enabled: false,
    paused: false,
    excludedApps: [],
    available: true,
    status: 'off',
    dataPath: 'private-test-directory',
  };
  let service: ActivityRecordingService;
  let bridge: { getState: jasmine.Spy; saveSettings: jasmine.Spy };
  let previous: unknown;
  beforeEach(() => {
    previous = window.ea;
    bridge = {
      getState: jasmine.createSpy().and.resolveTo(initial),
      saveSettings: jasmine
        .createSpy()
        .and.resolveTo({ ...initial, enabled: true, status: 'recording' }),
    };
    (window as unknown as { ea: unknown }).ea = { activityRecording: bridge };
    service = new ActivityRecordingService();
    Object.defineProperty(service, 'available', { value: true });
  });
  afterEach(() => {
    (window as unknown as { ea: unknown }).ea = previous;
  });
  it('loads the actual device state instead of guessing from the toggle', async () => {
    await service.refresh();
    expect(service.state()).toEqual(initial);
    expect(service.failed()).toBeFalse();
  });
  it('uses the saved native state after enabling', async () => {
    await service.save({ enabled: true, paused: false, excludedApps: ['private.exe'] });
    expect(service.state()?.status).toBe('recording');
    expect(bridge.saveSettings).toHaveBeenCalledWith({
      enabled: true,
      paused: false,
      excludedApps: ['private.exe'],
    });
  });
  it('rereads the real state and preserves the error after a failed save', async () => {
    bridge.saveSettings.and.rejectWith(new Error('ACTIVITY_START'));
    await service.save({ enabled: true, paused: false, excludedApps: [] });
    expect(service.state()).toEqual(initial);
    expect(service.failed()).toBeTrue();
  });
});
