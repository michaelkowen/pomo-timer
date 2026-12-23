/**
 * Mobile-friendly audio chime (Web Audio API), Wake Lock, vibration, and Notification helpers.
 */

let audioCtx = null;

function getAudioContext() {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  if (!audioCtx) {
    audioCtx = new AudioCtx();
  }
  return audioCtx;
}

/**
 * Unlock audio playback on mobile Safari/Chrome inside a user tap gesture.
 */
export function unlockAudio() {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
}

/**
 * Play a warm, bell-like harmonic chime.
 * Different gentle intervals for focus completion vs break completion.
 */
export function playChime(kind = 'focus') {
  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  const now = ctx.currentTime + 0.02;
  // Focus complete: uplifting warm triad (C5 -> E5 -> G5)
  // Break complete: crisp two-note ready chime (G5 -> C6)
  const notes = kind === 'focus'
    ? [
        { freq: 523.25, delay: 0.0, dur: 0.55, gain: 0.22 },
        { freq: 659.25, delay: 0.16, dur: 0.6, gain: 0.2 },
        { freq: 783.99, delay: 0.34, dur: 0.9, gain: 0.24 },
      ]
    : [
        { freq: 587.33, delay: 0.0, dur: 0.45, gain: 0.18 },
        { freq: 880.0, delay: 0.18, dur: 0.75, gain: 0.22 },
      ];

  for (const n of notes) {
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const gain = ctx.createGain();
    const overtoneGain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(n.freq, now + n.delay);

    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(n.freq * 2, now + n.delay);

    gain.gain.setValueAtTime(0.0001, now + n.delay);
    gain.gain.exponentialRampToValueAtTime(n.gain, now + n.delay + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + n.delay + n.dur);

    overtoneGain.gain.setValueAtTime(0.0001, now + n.delay);
    overtoneGain.gain.exponentialRampToValueAtTime(n.gain * 0.18, now + n.delay + 0.015);
    overtoneGain.gain.exponentialRampToValueAtTime(0.0001, now + n.delay + n.dur * 0.55);

    osc.connect(gain);
    overtone.connect(overtoneGain);
    overtoneGain.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now + n.delay);
    overtone.start(now + n.delay);
    osc.stop(now + n.delay + n.dur + 0.05);
    overtone.stop(now + n.delay + n.dur + 0.05);
  }
}

export function vibrate(pattern = [120, 60, 120]) {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore on unsupported devices
    }
  }
}

export function supportsNotifications() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export async function requestNotificationPermission() {
  if (!supportsNotifications()) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  if (Notification.permission === 'denied') return 'denied';
  try {
    return await Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

export function sendNotification(title, body) {
  if (!supportsNotifications() || Notification.permission !== 'granted') return;
  try {
    new Notification(title, {
      body,
      icon: './icons/icon-192.png',
      tag: 'pomo-timer-alert',
      renotify: true,
    });
  } catch {
    // Some mobile contexts only allow notifications via Service Worker registration
    if (navigator.serviceWorker && navigator.serviceWorker.ready) {
      navigator.serviceWorker.ready
        .then((reg) => reg.showNotification(title, { body, icon: './icons/icon-192.png', tag: 'pomo-timer-alert' }))
        .catch(() => {});
    }
  }
}

/**
 * Screen Wake Lock controller so phone screens stay on while sitting on a desk during focus.
 */
export class WakeLockController {
  constructor() {
    this.sentinel = null;
    this.shouldHold = false;
  }

  isSupported() {
    return typeof navigator !== 'undefined' && 'wakeLock' in navigator;
  }

  async setActive(active) {
    this.shouldHold = Boolean(active);
    if (!this.isSupported()) return;

    if (this.shouldHold) {
      await this._acquire();
    } else {
      await this._release();
    }
  }

  async handleVisibilityChange() {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible' && this.shouldHold) {
      await this._acquire();
    }
  }

  async _acquire() {
    if (!this.isSupported() || this.sentinel) return;
    try {
      this.sentinel = await navigator.wakeLock.request('screen');
      this.sentinel.addEventListener('release', () => {
        this.sentinel = null;
      });
    } catch {
      this.sentinel = null;
    }
  }

  async _release() {
    if (!this.sentinel) return;
    try {
      await this.sentinel.release();
    } catch {
      // Ignore
    } finally {
      this.sentinel = null;
    }
  }
}
