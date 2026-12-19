import {
  isAlertAudioBlocked,
  isAlertAudioUnlocked,
  playAdminSound,
  playNewOrderSound,
  playReadySound,
  playRegistrationSound,
  unlockAlertAudio,
} from '../notifications/sound';

/**
 * Centralized platform audio manager.
 *
 * - Distinct sounds: new orders (siren), customer registrations (soft
 *   two-tone), important admin events (low triple).
 * - The new-order alarm REPEATS every `repeatMs` (default 10s) until it is
 *   acknowledged (notification read / Stop Ringing) — registrations and
 *   approvals never start the repeating alarm.
 * - Enable Alerts, Test Sound, Mute/Unmute and Stop Ringing controls.
 * - Independent per-category preferences, persisted in localStorage.
 * - No overlapping audio: one alarm scheduler, one playback slot.
 * - One sound-playing tab: only the leader tab plays (set by runtime).
 * - Explicit user-gesture initialization (real pointer/key events only —
 *   no synthetic gestures) plus a visible autoplay-blocked state.
 */

export type AlertCategory = 'order' | 'registration' | 'admin';

export interface AudioPreferences {
  enabled: boolean;
  muted: boolean;
  /** Repeat interval for the new-order alarm (ms). */
  repeatMs: number;
  categories: Record<AlertCategory, boolean>;
  /** Native notification permission asked + granted (mirrored for UI). */
  nativeEnabled: boolean;
}

const STORAGE_KEY = 'luqma.platform.audio.v1';
const DEFAULT_PREFERENCES: AudioPreferences = {
  enabled: true,
  muted: false,
  repeatMs: 10_000,
  categories: { order: true, registration: true, admin: true },
  nativeEnabled: false,
};

export interface AudioState {
  preferences: AudioPreferences;
  ringing: boolean;
  /** True when audio was requested after a real gesture but is still blocked. */
  autoplayBlocked: boolean;
  /** True when a real user gesture has initialized WebAudio. */
  unlocked: boolean;
  /** False when this tab is not the sound-playing (leader) tab. */
  canPlay: boolean;
  lastError: string | null;
}

type Listener = (state: AudioState) => void;

function safeStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

function loadPreferences(): AudioPreferences {
  const storage = safeStorage();
  if (!storage) return { ...DEFAULT_PREFERENCES, categories: { ...DEFAULT_PREFERENCES.categories } };
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES, categories: { ...DEFAULT_PREFERENCES.categories } };
    const parsed = JSON.parse(raw) as Partial<AudioPreferences>;
    return {
      enabled: parsed.enabled ?? DEFAULT_PREFERENCES.enabled,
      muted: parsed.muted ?? DEFAULT_PREFERENCES.muted,
      repeatMs: clampRepeat(parsed.repeatMs ?? DEFAULT_PREFERENCES.repeatMs),
      categories: {
        order: parsed.categories?.order ?? true,
        registration: parsed.categories?.registration ?? true,
        admin: parsed.categories?.admin ?? true,
      },
      nativeEnabled: parsed.nativeEnabled ?? false,
    };
  } catch {
    return { ...DEFAULT_PREFERENCES, categories: { ...DEFAULT_PREFERENCES.categories } };
  }
}

function clampRepeat(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_PREFERENCES.repeatMs;
  return Math.min(60_000, Math.max(5_000, Math.round(value)));
}

export class AudioManager {
  private preferences: AudioPreferences = loadPreferences();
  private ringing = false;
  private autoplayBlocked = false;
  private soundLeader = true;
  private alarmTimer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<Listener>();
  private stateCache: AudioState;

  constructor() {
    this.stateCache = this.buildState();
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getState(): AudioState {
    return this.stateCache;
  }

  /** Call from REAL user gestures only (pointerdown/keydown listeners). */
  unlock(): void {
    unlockAlertAudio();
    const unlocked = isAlertAudioUnlocked();
    // Gesture seen but the context is still suspended ⇒ autoplay blocked.
    const blocked = unlocked && isAlertAudioBlocked();
    if (blocked !== this.autoplayBlocked || unlocked !== this.stateCache.unlocked) {
      this.autoplayBlocked = blocked;
      this.commit();
    }
  }

  /** Only the leader tab plays sound (single sound-playing tab). */
  setSoundLeader(isLeader: boolean): void {
    if (this.soundLeader === isLeader) return;
    this.soundLeader = isLeader;
    if (!isLeader) this.stopRinging();
    this.commit();
  }

  setPreferences(patch: Partial<AudioPreferences>): void {
    const next: AudioPreferences = {
      ...this.preferences,
      ...patch,
      repeatMs: patch.repeatMs !== undefined ? clampRepeat(patch.repeatMs) : this.preferences.repeatMs,
      categories: { ...this.preferences.categories, ...(patch.categories ?? {}) },
    };
    this.preferences = next;
    const storage = safeStorage();
    try {
      storage?.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* private mode — preferences stay in memory */
    }
    if (!next.enabled || next.muted) this.stopRinging();
    this.commit();
  }

  toggleMuted(): boolean {
    this.setPreferences({ muted: !this.preferences.muted });
    return this.preferences.muted;
  }

  /**
   * Plays an alert for the category. Order alerts start the repeating
   * alarm until acknowledged; registration/admin alerts are one-shot and
   * can never trigger the alarm. Returns whether sound was attempted.
   */
  playAlert(category: AlertCategory): boolean {
    const prefs = this.preferences;
    if (!prefs.enabled || prefs.muted || !prefs.categories[category]) return false;
    if (!this.soundLeader) return false;
    if (!isAlertAudioUnlocked()) {
      // No real gesture yet — remember that playback was requested so the
      // UI can show its visible autoplay/gesture warning.
      this.autoplayBlocked = true;
      this.commit();
      return false;
    }

    if (category === 'order') {
      const played = playNewOrderSound();
      if (!played) {
        this.autoplayBlocked = isAlertAudioBlocked();
        this.commit();
        return false;
      }
      this.startAlarm();
      return true;
    }

    const played =
      category === 'registration' ? playRegistrationSound() : playAdminSound();
    if (!played) {
      this.autoplayBlocked = isAlertAudioBlocked();
      this.commit();
    }
    return played;
  }

  /** Softer secondary cue (kept for parity with the owner dashboard). */
  playSecondary(): boolean {
    if (!this.preferences.enabled || this.preferences.muted || !this.soundLeader) return false;
    return playReadySound();
  }

  /** Test Sound control — plays one order siren burst (no alarm loop). */
  testSound(): boolean {
    if (!isAlertAudioUnlocked()) {
      unlockAlertAudio();
    }
    if (!isAlertAudioUnlocked()) {
      this.autoplayBlocked = true;
      this.commit();
      return false;
    }
    const played = playNewOrderSound();
    this.autoplayBlocked = !played && isAlertAudioBlocked();
    this.commit();
    return played;
  }

  /** Stop Ringing / acknowledgment — halts the repeating alarm. */
  stopRinging(): void {
    if (this.alarmTimer !== null) {
      clearInterval(this.alarmTimer);
      this.alarmTimer = null;
    }
    if (this.ringing) {
      this.ringing = false;
      this.commit();
    }
  }

  isRinging(): boolean {
    return this.ringing;
  }

  private startAlarm(): void {
    if (this.alarmTimer !== null) return; // never overlap alarms
    this.ringing = true;
    this.commit();
    this.alarmTimer = setInterval(() => {
      if (!this.preferences.enabled || this.preferences.muted || !this.soundLeader) {
        this.stopRinging();
        return;
      }
      playNewOrderSound();
    }, this.preferences.repeatMs);
  }

  private buildState(): AudioState {
    return {
      preferences: this.preferences,
      ringing: this.ringing,
      autoplayBlocked: this.autoplayBlocked,
      unlocked: isAlertAudioUnlocked(),
      canPlay: this.soundLeader,
      lastError: null,
    };
  }

  private commit(): void {
    this.stateCache = this.buildState();
    for (const listener of [...this.listeners]) {
      try {
        listener(this.stateCache);
      } catch {
        /* a broken subscriber must not break audio */
      }
    }
  }
}

/** The console-wide audio manager. */
export const platformAudio = new AudioManager();
