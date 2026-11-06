import { parseVoiceTask } from './voice-task-parser';

describe('parseVoiceTask', () => {
  const today = '2026-11-02';
  it('consumes the full clock and spoken reminder phrase', () => {
    expect(parseVoiceTask('晚上七点钟喊我去吃饭', today)).toEqual({
      title: '吃饭',
      date: today,
      time: '19:00',
      remind: true,
    });
  });
  it('defaults to today', () => {
    expect(parseVoiceTask('提交周报。', today)).toEqual({
      title: '提交周报',
      date: today,
      time: null,
      remind: false,
    });
  });
  it('extracts tomorrow, time and an explicit reminder', () => {
    expect(parseVoiceTask('明天下午三点提醒我提交周报', today)).toEqual({
      title: '提交周报',
      date: '2026-11-03',
      time: '15:00',
      remind: true,
    });
  });
  it('accepts normalized numeric clocks from the recognizer', () => {
    expect(parseVoiceTask('明天下午3:00提醒我提交周报', today).time).toBe('15:00');
  });
  it('does not create a reminder just because a time exists', () => {
    expect(parseVoiceTask('后天上午九点半开会', today)).toEqual({
      title: '开会',
      date: '2026-11-04',
      time: '09:30',
      remind: false,
    });
  });
  it('leaves an ambiguous clock in the title', () => {
    expect(parseVoiceTask('明天三点开会', today)).toEqual({
      title: '三点开会',
      date: '2026-11-03',
      time: null,
      remind: false,
      needsTimeConfirmation: true,
      requestedReminder: false,
    });
  });
  it('keeps a deadline separate from the default plan date', () => {
    expect(parseVoiceTask('本周五前交周报', today)).toEqual({
      title: '交周报',
      date: today,
      time: null,
      remind: false,
      deadlineDate: '2026-11-06',
      deadlineTime: null,
    });
  });
  it('understands bare weekdays and keeps impossible deadlines for review', () => {
    expect(parseVoiceTask('周五前交周报', today).deadlineDate).toBe('2026-11-06');
    const invalid = parseVoiceTask('2月30日前交周报', today);
    expect(invalid.deadlineDate).toBeUndefined();
    expect(invalid.title).toContain('2月30日');
    expect(invalid.needsReview).toBeTrue();
  });
  it('keeps both an explicit plan and deadline', () => {
    const draft = parseVoiceTask('本周四写周报，本周五前交', today);
    expect(draft.date).toBe('2026-11-05');
    expect(draft.deadlineDate).toBe('2026-11-06');
  });
  it('asks for confirmation for a nonstandard afternoon clock', () => {
    const draft = parseVoiceTask('下午七点提醒我吃饭', today);
    expect(draft.time).toBeNull();
    expect(draft.needsTimeConfirmation).toBeTrue();
    expect(draft.requestedReminder).toBeTrue();
  });
  it('keeps multiple items intact when rules cannot split reliably', () => {
    const draft = parseVoiceTask('整理资料，另外打电话给张工', today);
    expect(draft.title).toContain('另外');
    expect(draft.needsReview).toBeTrue();
  });
  it('supports explicitly unscheduled tasks', () => {
    expect(parseVoiceTask('暂不安排，整理资料', today)).toEqual({
      title: '整理资料',
      date: null,
      time: null,
      remind: false,
    });
  });
  it('uses a concrete date for next week', () => {
    expect(parseVoiceTask('下周一提交报告', today).date).toBe('2026-11-09');
  });
  it('validates calendar dates and preserves unsupported wording', () => {
    expect(parseVoiceTask('2026年2月30日开会', today).title).toBe('2026年2月30日开会');
    expect(parseVoiceTask('2026年12月1日开会', today).date).toBe('2026-12-01');
  });
  it('handles month boundaries', () => {
    expect(parseVoiceTask('明天开会', '2026-12-31').date).toBe('2027-01-01');
  });
});
