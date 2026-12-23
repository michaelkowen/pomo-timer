import { LocalStorageAdapter, DEFAULT_SETTINGS } from './storage.js';
import { PomodoroTimer, MODES } from './timer.js';
import {
  computeStats,
  groupSessionsByDay,
  formatCountdown,
  formatDuration,
  formatTimeRange,
  toLocalDateKey,
} from './stats.js';
import {
  unlockAudio,
  playChime,
  vibrate,
  supportsNotifications,
  requestNotificationPermission,
  sendNotification,
  WakeLockController,
} from './sound.js';

const DIAL_RADIUS = 122;
const DIAL_CIRCUMFERENCE = 2 * Math.PI * DIAL_RADIUS;

const storage = new LocalStorageAdapter();
const wakeLock = new WakeLockController();

let settings = storage.getSettings();
let currentView = 'timer';
let selectedChartDateKey = toLocalDateKey(new Date());
let toastTimer = null;

// DOM references
const els = {
  root: document.documentElement,
  metaTheme: document.getElementById('meta-theme-color'),
  navButtons: Array.from(document.querySelectorAll('[data-nav]')),
  views: {
    timer: document.getElementById('view-timer'),
    stats: document.getElementById('view-stats'),
    settings: document.getElementById('view-settings'),
  },
  headerTodayTime: document.getElementById('header-today-time'),
  btnTodayPill: document.getElementById('btn-today-pill'),

  // Timer
  modeButtons: Array.from(document.querySelectorAll('[data-mode-btn]')),
  dialTicks: document.getElementById('dial-ticks'),
  dialProgress: document.getElementById('dial-progress'),
  dialStatus: document.getElementById('dial-status'),
  dialTime: document.getElementById('dial-time'),
  cycleDots: document.getElementById('cycle-dots'),
  taskInput: document.getElementById('task-label-input'),
  btnTaskClear: document.getElementById('btn-task-clear'),
  recentChips: document.getElementById('recent-chips'),
  btnReset: document.getElementById('btn-reset'),
  btnToggle: document.getElementById('btn-toggle'),
  btnToggleIcon: document.getElementById('btn-toggle-icon'),
  btnToggleLabel: document.getElementById('btn-toggle-label'),
  btnSkip: document.getElementById('btn-skip'),
  btnLogEarly: document.getElementById('btn-log-early'),
  btnLogEarlyText: document.getElementById('btn-log-early-text'),

  // Stats
  statTodayTime: document.getElementById('stat-today-time'),
  statTodayCount: document.getElementById('stat-today-count'),
  statGoalWrap: document.getElementById('stat-goal-wrap'),
  statGoalFill: document.getElementById('stat-goal-fill'),
  statGoalText: document.getElementById('stat-goal-text'),
  statWeekTime: document.getElementById('stat-week-time'),
  statWeekCount: document.getElementById('stat-week-count'),
  statStreak: document.getElementById('stat-streak'),
  statStreakNote: document.getElementById('stat-streak-note'),
  statAllTime: document.getElementById('stat-all-time'),
  statAllCount: document.getElementById('stat-all-count'),
  chartSelectedLabel: document.getElementById('chart-selected-label'),
  chartBars: document.getElementById('chart-bars'),
  sessionLogList: document.getElementById('session-log-list'),
  btnManualLog: document.getElementById('btn-manual-log'),

  // Settings
  stepButtons: Array.from(document.querySelectorAll('[data-step]')),
  valFocus: document.getElementById('val-focusMinutes'),
  valShort: document.getElementById('val-shortBreakMinutes'),
  valLong: document.getElementById('val-longBreakMinutes'),
  valInterval: document.getElementById('val-longBreakInterval'),
  valGoal: document.getElementById('val-dailyGoalMinutes'),
  toggleAutoBreaks: document.getElementById('toggle-autoStartBreaks'),
  toggleAutoFocus: document.getElementById('toggle-autoStartFocus'),
  toggleWakeLock: document.getElementById('toggle-wakeLockEnabled'),
  wakeLockDesc: document.getElementById('wakelock-desc'),
  toggleSound: document.getElementById('toggle-soundEnabled'),
  btnTestSound: document.getElementById('btn-test-sound'),
  toggleNotif: document.getElementById('toggle-notificationsEnabled'),
  notifDesc: document.getElementById('notif-desc'),
  themeButtons: Array.from(document.querySelectorAll('[data-theme-opt]')),
  btnExportJson: document.getElementById('btn-export-json'),
  btnImportJson: document.getElementById('btn-import-json'),
  importFileInput: document.getElementById('import-file-input'),
  btnExportCsv: document.getElementById('btn-export-csv'),
  btnClearData: document.getElementById('btn-clear-data'),

  // Overlay
  toast: document.getElementById('toast'),
  modalBackdrop: document.getElementById('modal-backdrop'),
  modalTitle: document.getElementById('modal-title'),
  modalBody: document.getElementById('modal-body'),
  modalActions: document.getElementById('modal-actions'),
};

const PLAY_SVG = `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M7.5 5.25l11 6.75-11 6.75V5.25z"/></svg>`;
const PAUSE_SVG = `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><rect x="6.5" y="5" width="4" height="14" rx="1.5"/><rect x="13.5" y="5" width="4" height="14" rx="1.5"/></svg>`;

// Initialize PomodoroTimer with persisted snapshot (handles page reload / iOS eviction)
const timer = new PomodoroTimer({
  settings,
  initialSnapshot: storage.getActiveTimer(),
  onChange: (snap) => renderTimer(snap),
  onPersist: (snap) => storage.saveActiveTimer(snap),
  onComplete: (event) => handleTimerComplete(event),
});

function initDialGraphics() {
  els.dialProgress.style.strokeDasharray = `${DIAL_CIRCUMFERENCE} ${DIAL_CIRCUMFERENCE}`;
  els.dialProgress.style.strokeDashoffset = '0';

  // Render 60 subtle instrument ticks around the dial
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 60; i += 1) {
    const angle = (i * 6 - 90) * (Math.PI / 180);
    const isMajor = i % 5 === 0;
    const outerR = 144;
    const innerR = isMajor ? 136 : 139.5;
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', (150 + Math.cos(angle) * innerR).toFixed(2));
    line.setAttribute('y1', (150 + Math.sin(angle) * innerR).toFixed(2));
    line.setAttribute('x2', (150 + Math.cos(angle) * outerR).toFixed(2));
    line.setAttribute('y2', (150 + Math.sin(angle) * outerR).toFixed(2));
    line.setAttribute('stroke-width', isMajor ? '2' : '1.25');
    if (isMajor) line.classList.add('major');
    frag.appendChild(line);
  }
  els.dialTicks.appendChild(frag);
}

// Theme Handling
const mediaDark = window.matchMedia('(prefers-color-scheme: dark)');

function applyTheme() {
  const effective = settings.theme === 'system'
    ? (mediaDark.matches ? 'dark' : 'light')
    : settings.theme;
  els.root.setAttribute('data-theme', effective);
  els.metaTheme.setAttribute('content', effective === 'dark' ? '#141312' : '#FBF9F6');

  for (const btn of els.themeButtons) {
    btn.classList.toggle('is-active', btn.dataset.themeOpt === settings.theme);
  }
}

mediaDark.addEventListener('change', () => {
  if (settings.theme === 'system') applyTheme();
});

// Navigation
function switchView(viewName) {
  if (!els.views[viewName]) return;
  currentView = viewName;

  for (const [key, section] of Object.entries(els.views)) {
    section.classList.toggle('is-active', key === viewName);
  }
  for (const btn of els.navButtons) {
    btn.classList.toggle('is-active', btn.dataset.nav === viewName);
  }

  if (viewName === 'stats') {
    renderStats();
  } else if (viewName === 'settings') {
    renderSettings();
  }
}

// Toast
function showToast(message, durationMs = 2800) {
  els.toast.textContent = message;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, durationMs);
}

// Timer Completion Handler
function handleTimerComplete(event) {
  let loggedRecord = null;
  if (event.sessionData) {
    loggedRecord = storage.addSession(event.sessionData);
  }

  // Alert audio / vibration / notification if fresh (not hours after phone slept)
  const shouldAlert = !event.endedEarly && event.lateMs < 60_000;
  if (shouldAlert) {
    if (settings.soundEnabled) {
      playChime(event.mode === MODES.FOCUS ? 'focus' : 'break');
    }
    vibrate(event.mode === MODES.FOCUS ? [140, 70, 140] : [100]);
  }

  if (event.mode === MODES.FOCUS && loggedRecord) {
    const durText = formatDuration(loggedRecord.durationSec);
    const toastMsg = event.endedEarly
      ? `Logged ${durText} of focus`
      : `Focus complete · +${durText} logged`;
    showToast(toastMsg, 3400);

    if (shouldAlert && settings.notificationsEnabled) {
      sendNotification('Focus Complete!', `Great work — ${durText} added to your work log.`);
    }
  } else if (event.mode !== MODES.FOCUS) {
    showToast('Break finished · Ready to focus', 3000);
    if (shouldAlert && settings.notificationsEnabled) {
      sendNotification('Break Over', 'Ready for your next focus session?');
    }
  }

  renderHeaderToday();
  renderRecentChips();
  if (currentView === 'stats') {
    renderStats();
  }
}

// Render Timer View
function renderTimer(snap) {
  els.root.setAttribute('data-mode', snap.mode);

  // Mode tabs
  for (const btn of els.modeButtons) {
    const active = btn.dataset.modeBtn === snap.mode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  }

  // Countdown & Document Title
  const formatted = formatCountdown(snap.remainingMs);
  els.dialTime.textContent = formatted;

  const modeTitle = snap.mode === MODES.FOCUS
    ? 'Focus'
    : snap.mode === MODES.SHORT_BREAK
      ? 'Short Break'
      : 'Long Break';

  if (snap.status === 'running') {
    document.title = `${formatted} · ${modeTitle} — Pomo`;
  } else if (snap.status === 'paused') {
    document.title = `⏸ ${formatted} · ${modeTitle} — Pomo`;
  } else {
    document.title = 'Pomo — Focus & Work Tracker';
  }

  // Status caption
  let statusText = 'READY TO FOCUS';
  if (snap.status === 'running') {
    statusText = snap.mode === MODES.FOCUS ? 'FOCUSING' : 'ON BREAK';
  } else if (snap.status === 'paused') {
    statusText = 'PAUSED';
  } else if (snap.mode === MODES.SHORT_BREAK) {
    statusText = 'SHORT BREAK';
  } else if (snap.mode === MODES.LONG_BREAK) {
    statusText = 'LONG BREAK';
  }
  els.dialStatus.textContent = statusText;

  // Progress Ring (fills smoothly as time elapses; full ring when idle)
  const progress = timer.getProgress();
  const dashOffset = snap.status === 'idle' ? 0 : DIAL_CIRCUMFERENCE * progress;
  els.dialProgress.style.strokeDashoffset = String(dashOffset.toFixed(2));

  // Cycle Dots
  const totalDots = settings.longBreakInterval;
  els.cycleDots.innerHTML = '';
  for (let i = 0; i < totalDots; i += 1) {
    const dot = document.createElement('span');
    dot.className = 'cycle-dot';
    if (i < snap.completedFocusInCycle) {
      dot.classList.add('is-done');
    } else if (i === snap.completedFocusInCycle && snap.mode === MODES.FOCUS) {
      dot.classList.add('is-current');
    }
    els.cycleDots.appendChild(dot);
  }
  els.cycleDots.title = `${snap.completedFocusInCycle} of ${totalDots} focus blocks before long break`;

  // Primary CTA Button
  if (snap.status === 'running') {
    els.btnToggleIcon.innerHTML = PAUSE_SVG;
    els.btnToggleLabel.textContent = 'Pause';
    els.btnToggle.setAttribute('aria-label', 'Pause timer');
  } else if (snap.status === 'paused') {
    els.btnToggleIcon.innerHTML = PLAY_SVG;
    els.btnToggleLabel.textContent = 'Resume';
    els.btnToggle.setAttribute('aria-label', 'Resume timer');
  } else {
    els.btnToggleIcon.innerHTML = PLAY_SVG;
    els.btnToggleLabel.textContent = snap.mode === MODES.FOCUS ? 'Start Focus' : 'Start Break';
    els.btnToggle.setAttribute('aria-label', 'Start timer');
  }

  // Contextual "Finish & Log" button for partial focus sessions
  const canLog = timer.canLogPartial();
  els.btnLogEarly.hidden = !canLog;
  if (canLog) {
    const elapsedText = formatDuration(timer.getElapsedSec());
    els.btnLogEarlyText.textContent = `Finish & Log ${elapsedText}`;
  }

  // Task input sync (avoid clobbering while user actively types)
  if (document.activeElement !== els.taskInput && els.taskInput.value !== snap.label) {
    els.taskInput.value = snap.label;
  }
  els.btnTaskClear.hidden = !els.taskInput.value;

  // Manage Screen Wake Lock
  wakeLock.setActive(settings.wakeLockEnabled && snap.status === 'running');
}

function renderHeaderToday() {
  const sessions = storage.listSessions();
  const stats = computeStats(sessions);
  els.headerTodayTime.textContent = formatDuration(stats.todaySec);
}

function renderRecentChips() {
  const sessions = storage.listSessions();
  const { recentLabels } = computeStats(sessions);

  if (recentLabels.length === 0) {
    els.recentChips.hidden = true;
    els.recentChips.innerHTML = '';
    return;
  }

  els.recentChips.hidden = false;
  els.recentChips.innerHTML = '';
  for (const label of recentLabels) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chip';
    btn.textContent = label;
    btn.addEventListener('click', () => {
      els.taskInput.value = label;
      timer.setLabel(label);
      els.btnTaskClear.hidden = false;
    });
    els.recentChips.appendChild(btn);
  }
}

// Render Stats & Work Log View
function renderStats() {
  const sessions = storage.listSessions();
  const stats = computeStats(sessions);

  els.statTodayTime.textContent = formatDuration(stats.todaySec);
  els.statTodayCount.textContent = `${stats.todayCount} ${stats.todayCount === 1 ? 'session' : 'sessions'}`;

  // Daily goal progress bar
  if (settings.dailyGoalMinutes > 0) {
    els.statGoalWrap.hidden = false;
    const goalSec = settings.dailyGoalMinutes * 60;
    const pct = Math.min(100, Math.round((stats.todaySec / goalSec) * 100));
    els.statGoalFill.style.width = `${pct}%`;
    const goalLabel = formatDuration(goalSec);
    els.statGoalText.textContent = pct >= 100
      ? `Daily goal reached (${goalLabel})`
      : `${pct}% of ${goalLabel} daily goal`;
  } else {
    els.statGoalWrap.hidden = true;
  }

  els.statWeekTime.textContent = formatDuration(stats.weekSec);
  els.statWeekCount.textContent = `${stats.weekCount} ${stats.weekCount === 1 ? 'session' : 'sessions'}`;

  els.statStreak.textContent = `${stats.streakDays}d`;
  els.statStreakNote.textContent = stats.streakDays > 0
    ? (stats.todaySec > 0 ? 'Active today' : 'Keep it going today')
    : 'Start today';

  els.statAllTime.textContent = formatDuration(stats.allTimeSec);
  els.statAllCount.textContent = `${stats.allTimeCount} ${stats.allTimeCount === 1 ? 'session' : 'sessions'}`;

  renderChart(stats);
  renderSessionLog(sessions);
}

function renderChart(stats) {
  const days = stats.last7Days;
  if (!days.some((d) => d.dateKey === selectedChartDateKey)) {
    selectedChartDateKey = days[days.length - 1].dateKey;
  }

  const goalSec = settings.dailyGoalMinutes > 0 ? settings.dailyGoalMinutes * 60 : 0;
  const scaleMax = Math.max(stats.maxDaySec, goalSec, 25 * 60);

  const selectedDay = days.find((d) => d.dateKey === selectedChartDateKey) || days[days.length - 1];
  const dayPrefix = selectedDay.isToday ? 'Today' : selectedDay.shortDate;
  els.chartSelectedLabel.textContent = `${dayPrefix} · ${formatDuration(selectedDay.seconds)}${selectedDay.count ? ` (${selectedDay.count})` : ''}`;

  els.chartBars.innerHTML = '';

  // Optional dashed daily goal line
  if (goalSec > 0 && goalSec <= scaleMax) {
    const line = document.createElement('div');
    line.className = 'chart-goal-line';
    // Account for ~24px day label height at bottom of chart
    const usableHeightPct = 82;
    const bottomPct = 18 + (goalSec / scaleMax) * usableHeightPct;
    line.style.bottom = `${Math.min(96, bottomPct).toFixed(1)}%`;
    els.chartBars.appendChild(line);
  }

  for (const day of days) {
    const col = document.createElement('button');
    col.type = 'button';
    col.className = 'chart-col';
    col.setAttribute('role', 'listitem');
    if (day.isToday) col.classList.add('is-today');
    if (day.dateKey === selectedChartDateKey) col.classList.add('is-selected');
    col.setAttribute('aria-label', `${day.shortDate}: ${formatDuration(day.seconds)}`);

    const barWrap = document.createElement('div');
    barWrap.className = 'chart-bar-wrap';

    const bar = document.createElement('div');
    bar.className = 'chart-bar';
    if (day.seconds > 0) {
      bar.classList.add('has-data');
      const pct = Math.max(8, Math.round((day.seconds / scaleMax) * 100));
      bar.style.height = `${pct}%`;
    } else {
      bar.style.height = '4px';
    }
    barWrap.appendChild(bar);

    const label = document.createElement('span');
    label.className = 'chart-day';
    label.textContent = day.weekday;

    col.appendChild(barWrap);
    col.appendChild(label);
    col.addEventListener('click', () => {
      selectedChartDateKey = day.dateKey;
      renderChart(stats);
    });

    els.chartBars.appendChild(col);
  }
}

function renderSessionLog(sessions) {
  els.sessionLogList.innerHTML = '';
  const groups = groupSessionsByDay(sessions);

  if (groups.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'card empty-state';
    empty.textContent = 'No focus sessions tracked yet. Start a Pomodoro or tap "+ Log Time" to record work manually.';
    els.sessionLogList.appendChild(empty);
    return;
  }

  for (const group of groups) {
    const groupEl = document.createElement('div');
    groupEl.className = 'day-group';

    const header = document.createElement('div');
    header.className = 'day-group-header';
    header.innerHTML = `<span>${escapeHtml(group.heading)}</span><span>${formatDuration(group.totalSec)}</span>`;
    groupEl.appendChild(header);

    const card = document.createElement('div');
    card.className = 'day-group-card';

    for (const session of group.sessions) {
      const row = document.createElement('div');
      row.className = 'session-item';

      const main = document.createElement('div');
      main.className = 'session-main';

      const titleRow = document.createElement('div');
      titleRow.className = 'session-title-row';

      const title = document.createElement('span');
      title.className = 'session-title';
      if (session.label) {
        title.textContent = session.label;
      } else {
        title.textContent = 'Focus Session';
        title.classList.add('is-untitled');
      }
      titleRow.appendChild(title);

      if (session.source === 'manual') {
        const badge = document.createElement('span');
        badge.className = 'session-badge';
        badge.textContent = 'Manual';
        titleRow.appendChild(badge);
      } else if (!session.completed) {
        const badge = document.createElement('span');
        badge.className = 'session-badge';
        badge.textContent = 'Partial';
        titleRow.appendChild(badge);
      }

      const meta = document.createElement('span');
      meta.className = 'session-meta';
      meta.textContent = formatTimeRange(session.startedAt, session.endedAt);

      main.appendChild(titleRow);
      main.appendChild(meta);

      const right = document.createElement('div');
      right.className = 'session-right';

      const dur = document.createElement('span');
      dur.className = 'session-dur';
      dur.textContent = formatDuration(session.durationSec);

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'row-icon-btn';
      editBtn.title = 'Edit session';
      editBtn.setAttribute('aria-label', 'Edit session');
      editBtn.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
      editBtn.addEventListener('click', () => openEditSessionModal(session));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'row-icon-btn delete';
      delBtn.title = 'Delete session';
      delBtn.setAttribute('aria-label', 'Delete session');
      delBtn.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none"><path d="M5 7h14M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2m-7 0l1 12a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1l1-12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      delBtn.addEventListener('click', () => confirmDeleteSession(session));

      right.appendChild(dur);
      right.appendChild(editBtn);
      right.appendChild(delBtn);

      row.appendChild(main);
      row.appendChild(right);
      card.appendChild(row);
    }

    groupEl.appendChild(card);
    els.sessionLogList.appendChild(groupEl);
  }
}

// Render Settings View
function renderSettings() {
  els.valFocus.textContent = `${settings.focusMinutes}m`;
  els.valShort.textContent = `${settings.shortBreakMinutes}m`;
  els.valLong.textContent = `${settings.longBreakMinutes}m`;
  els.valInterval.textContent = `${settings.longBreakInterval}`;
  els.valGoal.textContent = settings.dailyGoalMinutes > 0
    ? formatDuration(settings.dailyGoalMinutes * 60)
    : 'Off';

  els.toggleAutoBreaks.checked = settings.autoStartBreaks;
  els.toggleAutoFocus.checked = settings.autoStartFocus;
  els.toggleWakeLock.checked = settings.wakeLockEnabled;
  els.toggleSound.checked = settings.soundEnabled;
  els.toggleNotif.checked = settings.notificationsEnabled;

  if (!wakeLock.isSupported()) {
    els.wakeLockDesc.textContent = 'Not supported by this browser';
    els.toggleWakeLock.disabled = true;
  } else {
    els.wakeLockDesc.textContent = 'Prevent dimming while timer runs';
    els.toggleWakeLock.disabled = false;
  }

  if (!supportsNotifications()) {
    els.notifDesc.textContent = 'Not supported in this browser (iOS requires Add to Home Screen)';
    els.toggleNotif.disabled = true;
  } else if (Notification.permission === 'denied') {
    els.notifDesc.textContent = 'Blocked in browser site settings';
    els.toggleNotif.disabled = false;
  } else {
    els.notifDesc.textContent = 'Alert when app is in background';
    els.toggleNotif.disabled = false;
  }

  applyTheme();
}

function updateSettingsPatch(patch) {
  settings = storage.saveSettings({ ...settings, ...patch });
  timer.updateSettings(settings);
  applyTheme();
  renderSettings();
  if (currentView === 'stats') renderStats();
}

// Modal Helpers
let activeModalCleanup = null;

function openModal({ title, bodyEl, actions }) {
  closeModal();
  els.modalTitle.textContent = title;
  els.modalBody.innerHTML = '';
  els.modalActions.innerHTML = '';

  if (typeof bodyEl === 'string') {
    const p = document.createElement('p');
    p.style.margin = '0';
    p.textContent = bodyEl;
    els.modalBody.appendChild(p);
  } else if (bodyEl) {
    els.modalBody.appendChild(bodyEl);
  }

  for (const act of actions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `modal-btn ${act.variant || 'secondary'}`;
    btn.textContent = act.label;
    btn.addEventListener('click', () => {
      const result = act.onClick ? act.onClick() : true;
      if (result !== false) closeModal();
    });
    els.modalActions.appendChild(btn);
  }

  els.modalBackdrop.hidden = false;

  const onKeyDown = (e) => {
    if (e.key === 'Escape') closeModal();
  };
  document.addEventListener('keydown', onKeyDown);
  activeModalCleanup = () => document.removeEventListener('keydown', onKeyDown);
}

function closeModal() {
  els.modalBackdrop.hidden = true;
  if (activeModalCleanup) {
    activeModalCleanup();
    activeModalCleanup = null;
  }
}

els.modalBackdrop.addEventListener('click', (e) => {
  if (e.target === els.modalBackdrop) closeModal();
});

function openManualLogModal() {
  const wrap = document.createElement('div');
  wrap.className = 'modal-body';

  const durGroup = document.createElement('div');
  durGroup.className = 'field-group';
  durGroup.innerHTML = `<label class="field-label" for="manual-minutes">Duration (minutes)</label>`;
  const durInput = document.createElement('input');
  durInput.id = 'manual-minutes';
  durInput.type = 'number';
  durInput.className = 'field-input';
  durInput.min = '1';
  durInput.max = '480';
  durInput.value = String(settings.focusMinutes);
  durGroup.appendChild(durInput);

  const presets = document.createElement('div');
  presets.className = 'preset-row';
  for (const mins of [15, 25, 45, 60]) {
    const pBtn = document.createElement('button');
    pBtn.type = 'button';
    pBtn.className = 'preset-btn';
    pBtn.textContent = `${mins}m`;
    pBtn.addEventListener('click', () => {
      durInput.value = String(mins);
    });
    presets.appendChild(pBtn);
  }
  durGroup.appendChild(presets);

  const labelGroup = document.createElement('div');
  labelGroup.className = 'field-group';
  labelGroup.innerHTML = `<label class="field-label" for="manual-label">What did you work on? (optional)</label>`;
  const labelInput = document.createElement('input');
  labelInput.id = 'manual-label';
  labelInput.type = 'text';
  labelInput.className = 'field-input';
  labelInput.maxLength = 80;
  labelInput.placeholder = 'e.g. Deep work, Reading, Writing';
  labelGroup.appendChild(labelInput);

  const dateGroup = document.createElement('div');
  dateGroup.className = 'field-group';
  dateGroup.innerHTML = `<label class="field-label" for="manual-date">Date</label>`;
  const dateInput = document.createElement('input');
  dateInput.id = 'manual-date';
  dateInput.type = 'date';
  dateInput.className = 'field-input';
  dateInput.value = toLocalDateKey(new Date());
  dateInput.max = toLocalDateKey(new Date());
  dateGroup.appendChild(dateInput);

  wrap.appendChild(durGroup);
  wrap.appendChild(labelGroup);
  wrap.appendChild(dateGroup);

  openModal({
    title: 'Log Work Session',
    bodyEl: wrap,
    actions: [
      { label: 'Cancel', variant: 'secondary' },
      {
        label: 'Save Session',
        variant: 'primary',
        onClick: () => {
          const mins = Math.round(Number(durInput.value));
          if (!Number.isFinite(mins) || mins < 1 || mins > 480) {
            showToast('Enter a duration between 1 and 480 minutes');
            return false;
          }
          const durationSec = mins * 60;
          const now = new Date();
          const chosenDate = dateInput.value || toLocalDateKey(now);
          let endDate = now;
          if (chosenDate !== toLocalDateKey(now)) {
            const [y, m, d] = chosenDate.split('-').map(Number);
            endDate = new Date(y, m - 1, d, 12, 0, 0);
          }
          const startDate = new Date(endDate.getTime() - durationSec * 1000);

          storage.addSession({
            type: 'focus',
            label: labelInput.value.trim(),
            startedAt: startDate.toISOString(),
            endedAt: endDate.toISOString(),
            durationSec,
            plannedSec: durationSec,
            completed: true,
            source: 'manual',
          });

          renderHeaderToday();
          renderRecentChips();
          renderStats();
          showToast(`Logged ${formatDuration(durationSec)}`);
          return true;
        },
      },
    ],
  });
}

function openEditSessionModal(session) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-body';

  const labelGroup = document.createElement('div');
  labelGroup.className = 'field-group';
  labelGroup.innerHTML = `<label class="field-label" for="edit-label">Task label</label>`;
  const labelInput = document.createElement('input');
  labelInput.id = 'edit-label';
  labelInput.type = 'text';
  labelInput.className = 'field-input';
  labelInput.maxLength = 80;
  labelInput.value = session.label || '';
  labelInput.placeholder = 'Focus Session';
  labelGroup.appendChild(labelInput);

  const durGroup = document.createElement('div');
  durGroup.className = 'field-group';
  durGroup.innerHTML = `<label class="field-label" for="edit-minutes">Duration (minutes)</label>`;
  const durInput = document.createElement('input');
  durInput.id = 'edit-minutes';
  durInput.type = 'number';
  durInput.className = 'field-input';
  durInput.min = '1';
  durInput.max = '480';
  durInput.value = String(Math.max(1, Math.round(session.durationSec / 60)));
  durGroup.appendChild(durInput);

  wrap.appendChild(labelGroup);
  wrap.appendChild(durGroup);

  openModal({
    title: 'Edit Session',
    bodyEl: wrap,
    actions: [
      { label: 'Cancel', variant: 'secondary' },
      {
        label: 'Save Changes',
        variant: 'primary',
        onClick: () => {
          const mins = Math.round(Number(durInput.value));
          if (!Number.isFinite(mins) || mins < 1 || mins > 480) {
            showToast('Enter a duration between 1 and 480 minutes');
            return false;
          }
          const durationSec = mins * 60;
          const endMs = Date.parse(session.endedAt);
          const startedAt = new Date(endMs - durationSec * 1000).toISOString();
          storage.updateSession(session.id, {
            label: labelInput.value.trim(),
            durationSec,
            startedAt,
          });
          renderHeaderToday();
          renderRecentChips();
          renderStats();
          showToast('Session updated');
          return true;
        },
      },
    ],
  });
}

function confirmDeleteSession(session) {
  const title = session.label || 'Focus Session';
  openModal({
    title: 'Delete session?',
    bodyEl: `Remove "${title}" (${formatDuration(session.durationSec)}) from your work log?`,
    actions: [
      { label: 'Cancel', variant: 'secondary' },
      {
        label: 'Delete',
        variant: 'danger',
        onClick: () => {
          storage.deleteSession(session.id);
          renderHeaderToday();
          renderRecentChips();
          renderStats();
          showToast('Session deleted');
        },
      },
    ],
  });
}

function requestModeSwitch(targetMode) {
  const snap = timer.getSnapshot();
  if (snap.mode === targetMode) return;

  // Protect in-progress focus work from accidental loss
  if (snap.mode === MODES.FOCUS && timer.canLogPartial()) {
    const elapsedText = formatDuration(timer.getElapsedSec());
    openModal({
      title: 'Switch timer mode?',
      bodyEl: `You have ${elapsedText} of tracked focus time in this session. Would you like to log it before switching?`,
      actions: [
        { label: 'Keep Focusing', variant: 'secondary' },
        {
          label: 'Discard',
          variant: 'danger',
          onClick: () => timer.setMode(targetMode),
        },
        {
          label: `Log ${elapsedText}`,
          variant: 'primary',
          onClick: () => {
            timer.finishEarlyAndLog();
            timer.setMode(targetMode);
          },
        },
      ],
    });
    return;
  }

  timer.setMode(targetMode);
}

// Download Helper
function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Wire Events
function bindEvents() {
  for (const btn of els.navButtons) {
    btn.addEventListener('click', () => switchView(btn.dataset.nav));
  }

  els.btnTodayPill.addEventListener('click', () => switchView('stats'));

  for (const btn of els.modeButtons) {
    btn.addEventListener('click', () => requestModeSwitch(btn.dataset.modeBtn));
  }

  els.btnToggle.addEventListener('click', () => {
    unlockAudio();
    timer.toggle();
  });

  els.btnReset.addEventListener('click', () => {
    if (timer.canLogPartial()) {
      const elapsedText = formatDuration(timer.getElapsedSec());
      openModal({
        title: 'Reset focus session?',
        bodyEl: `Reset without logging ${elapsedText}, or save your elapsed work first?`,
        actions: [
          { label: 'Cancel', variant: 'secondary' },
          {
            label: 'Reset',
            variant: 'danger',
            onClick: () => timer.reset(),
          },
          {
            label: `Log ${elapsedText}`,
            variant: 'primary',
            onClick: () => timer.finishEarlyAndLog(),
          },
        ],
      });
    } else {
      timer.reset();
    }
  });

  els.btnSkip.addEventListener('click', () => {
    if (timer.canLogPartial()) {
      const elapsedText = formatDuration(timer.getElapsedSec());
      openModal({
        title: 'Skip to break?',
        bodyEl: `You worked ${elapsedText} so far. Log this time before taking a break?`,
        actions: [
          { label: 'Cancel', variant: 'secondary' },
          {
            label: 'Skip Only',
            variant: 'danger',
            onClick: () => timer.skipPhase(),
          },
          {
            label: `Log ${elapsedText}`,
            variant: 'primary',
            onClick: () => timer.finishEarlyAndLog(),
          },
        ],
      });
    } else {
      timer.skipPhase();
    }
  });

  els.btnLogEarly.addEventListener('click', () => {
    unlockAudio();
    timer.finishEarlyAndLog();
  });

  els.taskInput.addEventListener('input', () => {
    const val = els.taskInput.value;
    els.btnTaskClear.hidden = !val;
    timer.setLabel(val);
  });

  els.btnTaskClear.addEventListener('click', () => {
    els.taskInput.value = '';
    els.btnTaskClear.hidden = true;
    timer.setLabel('');
    els.taskInput.focus();
  });

  els.btnManualLog.addEventListener('click', openManualLogModal);

  // Settings steppers
  const stepBounds = {
    focusMinutes: [1, 180],
    shortBreakMinutes: [1, 60],
    longBreakMinutes: [1, 90],
    longBreakInterval: [2, 10],
    dailyGoalMinutes: [0, 720],
  };

  for (const btn of els.stepButtons) {
    btn.addEventListener('click', () => {
      const key = btn.dataset.step;
      const delta = Number(btn.dataset.delta);
      const [min, max] = stepBounds[key] || [1, 180];
      const current = settings[key] ?? DEFAULT_SETTINGS[key];
      const next = Math.min(max, Math.max(min, current + delta));
      updateSettingsPatch({ [key]: next });
    });
  }

  els.toggleAutoBreaks.addEventListener('change', () => {
    updateSettingsPatch({ autoStartBreaks: els.toggleAutoBreaks.checked });
  });

  els.toggleAutoFocus.addEventListener('change', () => {
    updateSettingsPatch({ autoStartFocus: els.toggleAutoFocus.checked });
  });

  els.toggleWakeLock.addEventListener('change', () => {
    updateSettingsPatch({ wakeLockEnabled: els.toggleWakeLock.checked });
    const snap = timer.getSnapshot();
    wakeLock.setActive(settings.wakeLockEnabled && snap.status === 'running');
  });

  els.toggleSound.addEventListener('change', () => {
    updateSettingsPatch({ soundEnabled: els.toggleSound.checked });
  });

  els.btnTestSound.addEventListener('click', () => {
    unlockAudio();
    playChime('focus');
    vibrate([90]);
  });

  els.toggleNotif.addEventListener('change', async () => {
    if (els.toggleNotif.checked) {
      const perm = await requestNotificationPermission();
      if (perm === 'granted') {
        updateSettingsPatch({ notificationsEnabled: true });
        showToast('Notifications enabled');
      } else {
        els.toggleNotif.checked = false;
        updateSettingsPatch({ notificationsEnabled: false });
        showToast('Notification permission not granted');
      }
    } else {
      updateSettingsPatch({ notificationsEnabled: false });
    }
  });

  for (const btn of els.themeButtons) {
    btn.addEventListener('click', () => {
      updateSettingsPatch({ theme: btn.dataset.themeOpt });
    });
  }

  // Backup / Export / Import
  els.btnExportJson.addEventListener('click', () => {
    const payload = storage.exportBackup();
    const dateStamp = toLocalDateKey(new Date());
    downloadFile(
      JSON.stringify(payload, null, 2),
      `pomo-backup-${dateStamp}.json`,
      'application/json'
    );
    showToast('JSON backup exported');
  });

  els.btnImportJson.addEventListener('click', () => {
    els.importFileInput.value = '';
    els.importFileInput.click();
  });

  els.importFileInput.addEventListener('change', async () => {
    const file = els.importFileInput.files && els.importFileInput.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const result = storage.importBackup(parsed);
      settings = storage.getSettings();
      timer.updateSettings(settings);
      renderHeaderToday();
      renderRecentChips();
      renderSettings();
      if (currentView === 'stats') renderStats();
      showToast(`Merged: +${result.added} new, ${result.updated} updated`);
    } catch {
      showToast('Could not import file — invalid Pomo JSON backup');
    }
  });

  els.btnExportCsv.addEventListener('click', () => {
    const csv = storage.exportCsv();
    const dateStamp = toLocalDateKey(new Date());
    downloadFile(csv, `pomo-work-log-${dateStamp}.csv`, 'text/csv;charset=utf-8');
    showToast('CSV exported');
  });

  els.btnClearData.addEventListener('click', () => {
    openModal({
      title: 'Clear all work history?',
      bodyEl: 'This permanently removes all tracked focus sessions on this device. Export a JSON backup first if you want to keep a copy.',
      actions: [
        { label: 'Cancel', variant: 'secondary' },
        {
          label: 'Clear All',
          variant: 'danger',
          onClick: () => {
            storage.clearAllSessions();
            renderHeaderToday();
            renderRecentChips();
            renderStats();
            showToast('Work history cleared');
          },
        },
      ],
    });
  });

  // Reconcile wall clock & wake lock when returning from locked screen or background tab
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      timer.syncClock();
      wakeLock.handleVisibilityChange();
    }
  });

  // Desktop keyboard shortcuts (Space = Start/Pause, R = Reset when not typing)
  document.addEventListener('keydown', (e) => {
    if (currentView !== 'timer' || !els.modalBackdrop.hidden) return;
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.code === 'Space') {
      e.preventDefault();
      unlockAudio();
      timer.toggle();
    } else if (e.key === 'r' || e.key === 'R') {
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        els.btnReset.click();
      }
    }
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

// Boot
function init() {
  initDialGraphics();
  applyTheme();
  bindEvents();
  renderHeaderToday();
  renderRecentChips();
  renderSettings();
  renderTimer(timer.getSnapshot());
  timer.resumeTickerIfRunning();
  registerServiceWorker();
}

init();
