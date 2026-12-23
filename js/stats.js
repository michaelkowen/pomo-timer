/**
 * Pure analytics and formatting helpers for tracked work sessions.
 */

export function toLocalDateKey(dateInput) {
  const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDays(date, delta) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() + delta);
  return d;
}

export function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatDuration(totalSeconds, { compact = false } = {}) {
  const sec = Math.max(0, Math.round(totalSeconds));
  if (sec < 60) {
    return sec === 0 ? '0m' : `${sec}s`;
  }
  const totalMins = Math.round(sec / 60);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;

  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return compact ? `${hours}h ${mins}m` : `${hours}h ${mins}m`;
}

export function formatTimeRange(startedAt, endedAt) {
  const fmt = (iso) => {
    const d = new Date(iso);
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };
  return `${fmt(startedAt)} – ${fmt(endedAt)}`;
}

export function formatDayHeading(dateKey, now = new Date()) {
  const todayKey = toLocalDateKey(now);
  const yesterdayKey = toLocalDateKey(addDays(now, -1));
  if (dateKey === todayKey) return 'Today';
  if (dateKey === yesterdayKey) return 'Yesterday';

  const [y, m, d] = dateKey.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);
  const sameYear = dateObj.getFullYear() === now.getFullYear();
  return dateObj.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

/**
 * Compute aggregate work statistics: today, last 7 days, all-time, streak, and daily chart buckets.
 */
export function computeStats(sessions, now = new Date()) {
  const todayKey = toLocalDateKey(now);
  const dailyTotals = new Map(); // dateKey -> { seconds, count }

  let allTimeSec = 0;
  let allTimeCount = 0;

  for (const s of sessions) {
    if (s.deletedAt) continue;
    const key = toLocalDateKey(s.endedAt);
    const entry = dailyTotals.get(key) || { seconds: 0, count: 0 };
    entry.seconds += s.durationSec;
    entry.count += 1;
    dailyTotals.set(key, entry);

    allTimeSec += s.durationSec;
    allTimeCount += 1;
  }

  const todayEntry = dailyTotals.get(todayKey) || { seconds: 0, count: 0 };

  // Build rolling 7-day chart ending today
  const last7Days = [];
  let weekSec = 0;
  let weekCount = 0;
  let maxDaySec = 0;

  for (let offset = -6; offset <= 0; offset += 1) {
    const d = addDays(now, offset);
    const key = toLocalDateKey(d);
    const entry = dailyTotals.get(key) || { seconds: 0, count: 0 };
    const weekday = d.toLocaleDateString([], { weekday: 'short' }).slice(0, 3);
    const shortDate = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    last7Days.push({
      dateKey: key,
      weekday,
      shortDate,
      isToday: offset === 0,
      seconds: entry.seconds,
      count: entry.count,
    });
    weekSec += entry.seconds;
    weekCount += entry.count;
    if (entry.seconds > maxDaySec) maxDaySec = entry.seconds;
  }

  // Compute current streak (consecutive days ending today or yesterday with tracked focus time)
  let streakDays = 0;
  let cursorOffset = dailyTotals.has(todayKey) ? 0 : -1;
  while (true) {
    const key = toLocalDateKey(addDays(now, cursorOffset));
    const entry = dailyTotals.get(key);
    if (entry && entry.seconds > 0) {
      streakDays += 1;
      cursorOffset -= 1;
    } else {
      break;
    }
  }

  // Recent distinct non-empty labels for quick-pick chips
  const seenLabels = new Set();
  const recentLabels = [];
  for (const s of sessions) {
    if (!s.deletedAt && s.label) {
      const normalized = s.label.toLowerCase();
      if (!seenLabels.has(normalized)) {
        seenLabels.add(normalized);
        recentLabels.push(s.label);
        if (recentLabels.length >= 6) break;
      }
    }
  }

  return {
    todaySec: todayEntry.seconds,
    todayCount: todayEntry.count,
    weekSec,
    weekCount,
    allTimeSec,
    allTimeCount,
    streakDays,
    last7Days,
    maxDaySec,
    recentLabels,
  };
}

/**
 * Group sessions by local calendar day (newest first).
 */
export function groupSessionsByDay(sessions, now = new Date()) {
  const groups = new Map();

  for (const s of sessions) {
    if (s.deletedAt) continue;
    const key = toLocalDateKey(s.endedAt);
    if (!groups.has(key)) {
      groups.set(key, {
        dateKey: key,
        heading: formatDayHeading(key, now),
        totalSec: 0,
        sessions: [],
      });
    }
    const group = groups.get(key);
    group.sessions.push(s);
    group.totalSec += s.durationSec;
  }

  return Array.from(groups.values());
}
