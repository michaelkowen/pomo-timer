/**
 * Sync-ready local storage layer for Pomo work tracking.
 *
 * Uses a clean StorageAdapter interface backed by localStorage today.
 * Every session record carries a UUID, ISO timestamps, updatedAt, and
 * soft-delete deletedAt tombstones so a remote sync adapter (e.g. Supabase,
 * Firebase, or a self-hosted API) can be added later without changing UI code.
 */

export const STORAGE_KEYS = {
  SESSIONS: 'pomo_sessions_v1',
  SETTINGS: 'pomo_settings_v1',
  ACTIVE_TIMER: 'pomo_active_timer_v1',
};

export const DEFAULT_SETTINGS = Object.freeze({
  focusMinutes: 25,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  longBreakInterval: 4,
  dailyGoalMinutes: 120,
  autoStartBreaks: false,
  autoStartFocus: false,
  soundEnabled: true,
  notificationsEnabled: false,
  wakeLockEnabled: true,
  theme: 'system', // 'system' | 'light' | 'dark'
});

export function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback RFC4122-like v4 UUID
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function safeParse(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function clampInt(val, min, max, fallback) {
  const n = Math.round(Number(val));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function sanitizeSettings(input = {}) {
  const theme = ['system', 'light', 'dark'].includes(input.theme)
    ? input.theme
    : DEFAULT_SETTINGS.theme;

  return {
    focusMinutes: clampInt(input.focusMinutes, 1, 180, DEFAULT_SETTINGS.focusMinutes),
    shortBreakMinutes: clampInt(input.shortBreakMinutes, 1, 60, DEFAULT_SETTINGS.shortBreakMinutes),
    longBreakMinutes: clampInt(input.longBreakMinutes, 1, 90, DEFAULT_SETTINGS.longBreakMinutes),
    longBreakInterval: clampInt(input.longBreakInterval, 2, 10, DEFAULT_SETTINGS.longBreakInterval),
    dailyGoalMinutes: clampInt(input.dailyGoalMinutes, 0, 720, DEFAULT_SETTINGS.dailyGoalMinutes),
    autoStartBreaks: Boolean(input.autoStartBreaks),
    autoStartFocus: Boolean(input.autoStartFocus),
    soundEnabled: input.soundEnabled !== undefined ? Boolean(input.soundEnabled) : DEFAULT_SETTINGS.soundEnabled,
    notificationsEnabled: Boolean(input.notificationsEnabled),
    wakeLockEnabled: input.wakeLockEnabled !== undefined ? Boolean(input.wakeLockEnabled) : DEFAULT_SETTINGS.wakeLockEnabled,
    theme,
  };
}

export function normalizeSession(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const durationSec = Math.round(Number(raw.durationSec));
  if (!Number.isFinite(durationSec) || durationSec <= 0) return null;

  const nowIso = new Date().toISOString();
  const endedAt = typeof raw.endedAt === 'string' && !Number.isNaN(Date.parse(raw.endedAt))
    ? raw.endedAt
    : nowIso;
  const startedAt = typeof raw.startedAt === 'string' && !Number.isNaN(Date.parse(raw.startedAt))
    ? raw.startedAt
    : new Date(Date.parse(endedAt) - durationSec * 1000).toISOString();
  const plannedSec = Math.max(
    durationSec,
    Math.round(Number(raw.plannedSec)) || durationSec
  );

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateId(),
    type: 'focus',
    label: typeof raw.label === 'string' ? raw.label.trim().slice(0, 80) : '',
    startedAt,
    endedAt,
    durationSec,
    plannedSec,
    completed: raw.completed !== undefined ? Boolean(raw.completed) : true,
    source: raw.source === 'manual' ? 'manual' : 'timer',
    updatedAt: typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt))
      ? raw.updatedAt
      : endedAt,
    deletedAt: typeof raw.deletedAt === 'string' && !Number.isNaN(Date.parse(raw.deletedAt))
      ? raw.deletedAt
      : null,
  };
}

/**
 * LocalStorageAdapter — default offline-first persistence adapter.
 * Accepts any Web Storage-compatible backend (window.localStorage or an in-memory mock for tests).
 */
export class LocalStorageAdapter {
  constructor(storageBackend = null) {
    this.backend = storageBackend || (typeof window !== 'undefined' ? window.localStorage : null);
  }

  _getItem(key) {
    if (!this.backend) return null;
    try {
      return this.backend.getItem(key);
    } catch {
      return null;
    }
  }

  _setItem(key, value) {
    if (!this.backend) return;
    try {
      this.backend.setItem(key, value);
    } catch {
      // Ignore quota errors gracefully
    }
  }

  _removeItem(key) {
    if (!this.backend) return;
    try {
      this.backend.removeItem(key);
    } catch {
      // Ignore
    }
  }

  getAllSessionsRaw() {
    const parsed = safeParse(this._getItem(STORAGE_KEYS.SESSIONS), []);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeSession).filter(Boolean);
  }

  listSessions() {
    return this.getAllSessionsRaw()
      .filter((s) => !s.deletedAt)
      .sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt));
  }

  saveSessionsRaw(sessions) {
    this._setItem(STORAGE_KEYS.SESSIONS, JSON.stringify(sessions));
  }

  addSession(input) {
    const nowIso = new Date().toISOString();
    const record = normalizeSession({
      id: generateId(),
      updatedAt: nowIso,
      deletedAt: null,
      ...input,
    });
    if (!record) return null;

    const all = this.getAllSessionsRaw();
    all.push(record);
    this.saveSessionsRaw(all);
    return record;
  }

  updateSession(id, patch) {
    const all = this.getAllSessionsRaw();
    const idx = all.findIndex((s) => s.id === id);
    if (idx === -1) return null;

    const existing = all[idx];
    const updated = normalizeSession({
      ...existing,
      ...patch,
      id: existing.id,
      updatedAt: new Date().toISOString(),
    });
    if (!updated) return null;

    all[idx] = updated;
    this.saveSessionsRaw(all);
    return updated;
  }

  deleteSession(id) {
    const all = this.getAllSessionsRaw();
    const idx = all.findIndex((s) => s.id === id);
    if (idx === -1) return false;

    const nowIso = new Date().toISOString();
    all[idx] = {
      ...all[idx],
      deletedAt: nowIso,
      updatedAt: nowIso,
    };
    this.saveSessionsRaw(all);
    return true;
  }

  clearAllSessions() {
    this.saveSessionsRaw([]);
  }

  getSettings() {
    const parsed = safeParse(this._getItem(STORAGE_KEYS.SETTINGS), {});
    return sanitizeSettings(parsed);
  }

  saveSettings(settings) {
    const clean = sanitizeSettings(settings);
    this._setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(clean));
    return clean;
  }

  getActiveTimer() {
    return safeParse(this._getItem(STORAGE_KEYS.ACTIVE_TIMER), null);
  }

  saveActiveTimer(snapshot) {
    if (!snapshot) {
      this._removeItem(STORAGE_KEYS.ACTIVE_TIMER);
      return;
    }
    this._setItem(STORAGE_KEYS.ACTIVE_TIMER, JSON.stringify(snapshot));
  }

  /**
   * Export full portable JSON payload (including tombstones for lossless sync/merge).
   */
  exportBackup() {
    return {
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      settings: this.getSettings(),
      sessions: this.getAllSessionsRaw(),
    };
  }

  /**
   * Idempotent Last-Write-Wins merge by session ID.
   * Safe to run repeatedly when manually syncing between phone and desktop.
   */
  importBackup(payload) {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.sessions)) {
      throw new Error('Invalid backup file format.');
    }

    const existing = this.getAllSessionsRaw();
    const byId = new Map(existing.map((s) => [s.id, s]));

    let added = 0;
    let updated = 0;

    for (const raw of payload.sessions) {
      const incoming = normalizeSession(raw);
      if (!incoming) continue;

      const current = byId.get(incoming.id);
      if (!current) {
        byId.set(incoming.id, incoming);
        if (!incoming.deletedAt) added += 1;
      } else if (Date.parse(incoming.updatedAt) > Date.parse(current.updatedAt)) {
        byId.set(incoming.id, incoming);
        updated += 1;
      }
    }

    this.saveSessionsRaw(Array.from(byId.values()));

    if (payload.settings && typeof payload.settings === 'object') {
      this.saveSettings({ ...this.getSettings(), ...payload.settings });
    }

    return { added, updated, totalActive: this.listSessions().length };
  }

  exportCsv() {
    const sessions = this.listSessions();
    const header = ['Date', 'Start Time', 'End Time', 'Duration (min)', 'Label', 'Status', 'Source'];
    const escapeCell = (val) => {
      const str = String(val ?? '');
      if (/[",\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };

    const rows = sessions.map((s) => {
      const start = new Date(s.startedAt);
      const end = new Date(s.endedAt);
      const dateStr = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
      const startTime = `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`;
      const endTime = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
      const mins = (s.durationSec / 60).toFixed(1);
      const status = s.completed ? 'Completed' : 'Partial';
      return [dateStr, startTime, endTime, mins, s.label || 'Focus Session', status, s.source]
        .map(escapeCell)
        .join(',');
    });

    return [header.join(','), ...rows].join('\n');
  }
}
