export interface VoiceTaskDraft {
  title: string;
  date: string | null;
  time: string | null;
  remind: boolean;
  deadlineDate?: string | null;
  deadlineTime?: string | null;
  needsTimeConfirmation?: boolean;
  requestedReminder?: boolean;
  needsReview?: boolean;
}

const chineseNumber = (text: string): number => {
  if (/^\d+$/.test(text)) return Number(text);
  const digits = '零一二三四五六七八九';
  const normalized = text.replace(/两/g, '二');
  if (normalized.includes('十')) {
    const [tens, ones] = normalized.split('十');
    const tensValue = (tens ? digits.indexOf(tens) : 1) * 10;
    return tensValue + (ones ? digits.indexOf(ones) : 0);
  }
  return digits.indexOf(normalized);
};

// Only consume supported, explicit expressions. Uncertain wording stays editable.
export const parseVoiceTask = (text: string, today: string): VoiceTaskDraft => {
  let title = text.trim();
  const deadline = title.match(
    /((?:今天|明天|后天|(?:(?:本|这|下)?周|下星期|星期)[一二三四五六日天]|(?:\d{4}年)?\d{1,2}月\d{1,2}[日号])(?:(?:凌晨|早上|上午|中午|下午|晚上)[零一二两三四五六七八九十\d]{1,3}[点时](?:钟)?)?)(?:之前|前)/,
  );
  const parsedDeadline = deadline
    ? parseVoiceTask(`${deadline[1]} __deadline__`, today)
    : null;
  const deadlineDraft = parsedDeadline?.title === '__deadline__' ? parsedDeadline : null;
  if (deadline && deadlineDraft) title = title.replace(deadline[0], '');
  let date: string | null = today;
  let time: string | null = null;
  const base = new Date(`${today}T12:00:00`);
  const dateStr = (value: Date): string =>
    `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
  if (/暂不安排/.test(title)) {
    date = null;
    title = title.replace(/暂不安排[，,：:]?/, '');
  } else {
    const relative = title.match(/今天|明天|后天/);
    const weekday = title.match(/((?:本|这|下)?周|下星期|星期)([一二三四五六日天])/);
    const absolute = title.match(/(?:(\d{4})年)?(\d{1,2})月(\d{1,2})[日号]/);
    if (relative) {
      base.setDate(base.getDate() + ['今天', '明天', '后天'].indexOf(relative[0]));
      date = dateStr(base);
      title = title.replace(relative[0], '');
    } else if (weekday) {
      const day = '一二三四五六日天'.indexOf(weekday[2]);
      base.setDate(
        base.getDate() -
          ((base.getDay() + 6) % 7) +
          Math.min(day, 6) +
          (weekday[1].startsWith('下') ? 7 : 0),
      );
      if (['周', '星期'].includes(weekday[1]) && base < new Date(`${today}T12:00:00`))
        base.setDate(base.getDate() + 7);
      date = dateStr(base);
      title = title.replace(weekday[0], '');
    } else if (absolute) {
      const year = Number(absolute[1] || base.getFullYear());
      const month = Number(absolute[2]);
      const day = Number(absolute[3]);
      const candidate = new Date(year, month - 1, day, 12);
      if (
        candidate.getFullYear() === year &&
        candidate.getMonth() === month - 1 &&
        candidate.getDate() === day
      ) {
        date = dateStr(candidate);
        title = title.replace(absolute[0], '');
      }
    }
  }
  const colonClock = title.match(/(凌晨|早上|上午|中午|下午|晚上)(\d{1,2})[:：](\d{2})/);
  const clock =
    colonClock ||
    title.match(
      /(凌晨|早上|上午|中午|下午|晚上)([零一二两三四五六七八九十\d]{1,3})[点时](?:钟)?(半|[零一二两三四五六七八九十\d]{1,3}分?)?/,
    );
  if (clock && date) {
    let hours = chineseNumber(clock[2]);
    const minutes =
      clock[3] === '半' ? 30 : clock[3] ? chineseNumber(clock[3].replace(/分$/, '')) : 0;
    if (hours >= 0 && hours <= 12 && minutes >= 0 && minutes < 60) {
      if (['下午', '晚上', '中午'].includes(clock[1]) && hours < 12) hours += 12;
      if (clock[1] === '凌晨' && hours === 12) hours = 0;
      time = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
      title = title.replace(clock[0], '');
    }
  }
  const remind = !!time && /(提醒我|叫我|喊我)/.test(title);
  if (remind) title = title.replace(/(提醒我|叫我|喊我)(?:去)?/, '');
  title = title.replace(/^[\s，,：:]+|[\s，,。！!]+$/g, '');
  // A date-only utterance must not become an empty task.
  const ambiguous = !!date && /[零一二两三四五六七八九十\d]+[点时]/.test(title) && !time;
  const nonstandard = /下午(?:[七八九十]|[7-9]|1[01])[点时]/.test(text);
  return {
    title: title || text.trim(),
    date,
    time: nonstandard ? null : time,
    remind: nonstandard ? false : remind,
    ...(deadlineDraft
      ? { deadlineDate: deadlineDraft.date, deadlineTime: deadlineDraft.time }
      : {}),
    ...(ambiguous || nonstandard
      ? {
          needsTimeConfirmation: true,
          requestedReminder: /(提醒我|叫我|喊我)/.test(text),
        }
      : {}),
    ...(/另外|再记一件|每周|每天|每月|重复|#|标签/.test(text) ||
    (deadline && !deadlineDraft)
      ? { needsReview: true }
      : {}),
  };
};
