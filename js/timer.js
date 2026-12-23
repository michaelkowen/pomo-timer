/**
 * Wall-clock accurate PomodoroTimer engine.
 *
 * Uses epoch timestamps (endTimeMs) rather than decrementing counters so
 * timers stay accurate when phones lock or background tabs are throttled.
 */

export const MODES = Object.freeze({
  FOCUS: 'focus',
  SHORT_BREAK: 'shortBreak',
  LONG_BREAK: 'longBreak',
});

export const MIN_PARTIAL_LOG_SEC = 30;

export class PomodoroTimer {
  constructor({ settings, initialSnapshot = null, nowFn = () => Date.now(), onChange, onComplete, onPersist }) {
    this.settings = settings;
    this.nowFn = nowFn;
    this.onChange = onChange || (() => {});
    this.onComplete = onComplete || (() => {});
    this.onPersist = onPersist || (() => {});

    this.mode = MODES.FOCUS;
    this.status = 'idle'; // 'idle' | 'running' | 'paused'
    this.plannedMs = this.getDurationMs(MODES.FOCUS);
    this.remainingMs = this.plannedMs;
    this.endTimeMs = null;
    this.startedAtIso = null;
    this.label = '';
    this.completedFocusInCycle = 0;

    this._intervalId = null;

    if (initialSnapshot) {
      this._hydrate(initialSnapshot);
    }
  }

  getDurationMs(mode) {
    if (mode === MODES.SHORT_BREAK) return this.settings.shortBreakMinutes * 60 * 1000;
    if (mode === MODES.LONG_BREAK) return this.settings.longBreakMinutes * 60 * 1000;
    return this.settings.focusMinutes * 60 * 1000;
  }

  _hydrate(snap) {
    const validModes = Object.values(MODES);
    if (!snap || !validModes.includes(snap.mode)) return;

    this.mode = snap.mode;
    this.completedFocusInCycle = Math.max(0, Math.round(Number(snap.completedFocusInCycle) || 0));
    this.label = typeof snap.label === 'string' ? snap.label : '';
    this.plannedMs = Math.max(1000, Number(snap.plannedMs) || this.getDurationMs(this.mode));
    this.startedAtIso = typeof snap.startedAtIso === 'string' ? snap.startedAtIso : null;

    if (snap.status === 'running' && Number.isFinite(snap.endTimeMs)) {
      this.status = 'running';
      this.endTimeMs = snap.endTimeMs;
      this.remainingMs = Math.max(0, this.endTimeMs - this.nowFn());
    } else if (snap.status === 'paused' && Number.isFinite(snap.remainingMs)) {
      this.status = 'paused';
      this.endTimeMs = null;
      this.remainingMs = Math.max(0, Math.min(this.plannedMs, snap.remainingMs));
    } else {
      this.status = 'idle';
      this.endTimeMs = null;
      this.plannedMs = this.getDurationMs(this.mode);
      this.remainingMs = this.plannedMs;
      this.startedAtIso = null;
    }
  }

  getSnapshot() {
    return {
      mode: this.mode,
      status: this.status,
      plannedMs: this.plannedMs,
      remainingMs: this.getRemainingMs(),
      endTimeMs: this.endTimeMs,
      startedAtIso: this.startedAtIso,
      label: this.label,
      completedFocusInCycle: this.completedFocusInCycle,
    };
  }

  getRemainingMs() {
    if (this.status === 'running' && this.endTimeMs !== null) {
      return Math.max(0, this.endTimeMs - this.nowFn());
    }
    return this.remainingMs;
  }

  getElapsedSec() {
    if (this.status === 'idle') return 0;
    const elapsedMs = Math.max(0, this.plannedMs - this.getRemainingMs());
    return Math.floor(elapsedMs / 1000);
  }

  getProgress() {
    if (this.plannedMs <= 0) return 0;
    const remaining = this.getRemainingMs();
    return Math.min(1, Math.max(0, (this.plannedMs - remaining) / this.plannedMs));
  }

  canLogPartial() {
    return this.mode === MODES.FOCUS && this.status !== 'idle' && this.getElapsedSec() >= MIN_PARTIAL_LOG_SEC;
  }

  setLabel(label) {
    this.label = String(label || '').slice(0, 80);
    this._persist();
  }

  updateSettings(newSettings) {
    this.settings = newSettings;
    if (this.status === 'idle') {
      this.plannedMs = this.getDurationMs(this.mode);
      this.remainingMs = this.plannedMs;
    }
    if (this.completedFocusInCycle >= this.settings.longBreakInterval) {
      this.completedFocusInCycle = this.completedFocusInCycle % this.settings.longBreakInterval;
    }
    this._persist();
    this._emitChange();
  }

  start() {
    if (this.status === 'running') return;
    const now = this.nowFn();

    if (this.status === 'idle') {
      this.plannedMs = this.getDurationMs(this.mode);
      this.remainingMs = this.plannedMs;
      this.startedAtIso = new Date(now).toISOString();
    }

    this.status = 'running';
    this.endTimeMs = now + this.remainingMs;
    this._startTicker();
    this._persist();
    this._emitChange();
  }

  pause() {
    if (this.status !== 'running') return;
    this.remainingMs = this.getRemainingMs();
    this.endTimeMs = null;
    this.status = 'paused';
    this._stopTicker();
    this._persist();
    this._emitChange();
  }

  toggle() {
    if (this.status === 'running') {
      this.pause();
    } else {
      this.start();
    }
  }

  reset() {
    this._stopTicker();
    this.status = 'idle';
    this.endTimeMs = null;
    this.plannedMs = this.getDurationMs(this.mode);
    this.remainingMs = this.plannedMs;
    this.startedAtIso = null;
    this._persist();
    this._emitChange();
  }

  setMode(newMode) {
    if (!Object.values(MODES).includes(newMode)) return;
    this._stopTicker();
    this.mode = newMode;
    this.status = 'idle';
    this.endTimeMs = null;
    this.plannedMs = this.getDurationMs(newMode);
    this.remainingMs = this.plannedMs;
    this.startedAtIso = null;
    this._persist();
    this._emitChange();
  }

  /**
   * Finish the current focus session early and log the actual elapsed work time.
   * Returns the completed session payload or null if below threshold.
   */
  finishEarlyAndLog() {
    if (!this.canLogPartial()) return null;

    const now = this.nowFn();
    const durationSec = this.getElapsedSec();
    const plannedSec = Math.round(this.plannedMs / 1000);
    const endedAt = new Date(now).toISOString();
    const startedAt = this.startedAtIso || new Date(now - durationSec * 1000).toISOString();

    const completedPayload = {
      mode: MODES.FOCUS,
      completed: false,
      endedEarly: true,
      lateMs: 0,
      sessionData: {
        type: 'focus',
        label: this.label.trim(),
        startedAt,
        endedAt,
        durationSec,
        plannedSec,
        completed: false,
        source: 'timer',
      },
    };

    this._advanceAfterFinish(MODES.FOCUS, { allowAutoStart: false });
    this.onComplete(completedPayload);
    return completedPayload;
  }

  /**
   * Skip directly to the next phase in the Pomodoro cycle without logging work.
   */
  skipPhase() {
    const finishedMode = this.mode;
    this._advanceAfterFinish(finishedMode, { allowAutoStart: false, countCycle: false });
  }

  /**
   * Reconcile wall clock (called every tick, on visibilitychange, and right after hydration).
   */
  syncClock() {
    if (this.status !== 'running' || this.endTimeMs === null) {
      this._emitChange();
      return false;
    }

    const now = this.nowFn();
    const remaining = this.endTimeMs - now;

    if (remaining <= 0) {
      const lateMs = Math.abs(remaining);
      this._handleNaturalCompletion(lateMs);
      return true;
    }

    this.remainingMs = remaining;
    this._emitChange();
    return false;
  }

  /**
   * Resume ticker if hydrated in a running state.
   */
  resumeTickerIfRunning() {
    if (this.status === 'running') {
      const finished = this.syncClock();
      if (!finished && this.status === 'running') {
        this._startTicker();
      }
    }
  }

  _handleNaturalCompletion(lateMs = 0) {
    const finishedMode = this.mode;
    const endedMs = this.endTimeMs || this.nowFn();
    const durationSec = Math.round(this.plannedMs / 1000);
    const endedAt = new Date(endedMs).toISOString();
    const startedAt = this.startedAtIso || new Date(endedMs - this.plannedMs).toISOString();

    const completedPayload = {
      mode: finishedMode,
      completed: true,
      endedEarly: false,
      lateMs,
      sessionData: finishedMode === MODES.FOCUS
        ? {
            type: 'focus',
            label: this.label.trim(),
            startedAt,
            endedAt,
            durationSec,
            plannedSec: durationSec,
            completed: true,
            source: 'timer',
          }
        : null,
    };

    // Only auto-start the next phase if completion happened live (not hours ago while phone slept)
    const allowAutoStart = lateMs < 15_000;
    this._advanceAfterFinish(finishedMode, { allowAutoStart, countCycle: true });
    this.onComplete(completedPayload);
  }

  _advanceAfterFinish(finishedMode, { allowAutoStart = false, countCycle = true } = {}) {
    this._stopTicker();

    let nextMode = MODES.FOCUS;
    if (finishedMode === MODES.FOCUS) {
      if (countCycle) {
        this.completedFocusInCycle += 1;
      }
      if (this.completedFocusInCycle >= this.settings.longBreakInterval) {
        nextMode = MODES.LONG_BREAK;
      } else {
        nextMode = MODES.SHORT_BREAK;
      }
    } else if (finishedMode === MODES.LONG_BREAK) {
      this.completedFocusInCycle = 0;
      nextMode = MODES.FOCUS;
    } else {
      nextMode = MODES.FOCUS;
    }

    this.mode = nextMode;
    this.status = 'idle';
    this.endTimeMs = null;
    this.plannedMs = this.getDurationMs(nextMode);
    this.remainingMs = this.plannedMs;
    this.startedAtIso = null;

    const shouldAutoStart = allowAutoStart && (
      (nextMode === MODES.FOCUS && this.settings.autoStartFocus) ||
      (nextMode !== MODES.FOCUS && this.settings.autoStartBreaks)
    );

    if (shouldAutoStart) {
      this.start();
    } else {
      this._persist();
      this._emitChange();
    }
  }

  _startTicker() {
    this._stopTicker();
    if (typeof setInterval === 'function') {
      this._intervalId = setInterval(() => this.syncClock(), 250);
    }
  }

  _stopTicker() {
    if (this._intervalId !== null && typeof clearInterval === 'function') {
      clearInterval(this._intervalId);
      this._intervalId = null;
    }
  }

  _persist() {
    this.onPersist(this.getSnapshot());
  }

  _emitChange() {
    this.onChange(this.getSnapshot());
  }

  destroy() {
    this._stopTicker();
  }
}
