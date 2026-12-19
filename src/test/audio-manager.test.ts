import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioManager } from '../features/platform/audioManager';

/**
 * Centralized sound manager: gesture unlock + autoplay warning, per-category
 * prefs (enable/mute/interval), distinct sounds, 10s repeat alarm until
 * acknowledged, registration/admin one-shots (never alarm), one-sound-tab
 * leader gate, Test Sound, preference persistence.
 *
 * NOTE: `sound.ts` caches one module-level AudioContext — all tests share
 * a single fake context whose counters are reset per test.
 */

class FakeAudioContext {
  state: 'running' | 'suspended' = 'running';
  currentTime = 0;
  destination = {};
  oscillatorCount = 0;
  resumeCount = 0;
  resume(): Promise<void> {
    this.resumeCount += 1;
    // Deliberately does not flip `state` — models a browser that keeps the
    // context suspended despite resume() (autoplay still blocked).
    return Promise.resolve();
  }
  createOscillator() {
    this.oscillatorCount += 1;
    return {
      type: 'square',
      frequency: { setValueAtTime: () => undefined },
      connect: () => undefined,
      start: () => undefined,
      stop: () => undefined,
    };
  }
  createGain() {
    return {
      gain: {
        setValueAtTime: () => undefined,
        exponentialRampToValueAtTime: () => undefined,
        linearRampToValueAtTime: () => undefined,
      },
      connect: () => undefined,
    };
  }
}

/** One shared context for the whole file (sound.ts caches it). */
const sharedCtx = new FakeAudioContext();

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    dump: () => Object.fromEntries(map),
  };
}

function installWindow(storage = fakeStorage()) {
  vi.stubGlobal('window', {
    AudioContext: function AudioContextStub() {
      return sharedCtx;
    },
    localStorage: storage,
    setTimeout,
    clearTimeout,
  });
  return { ctx: sharedCtx, storage };
}

describe('AudioManager — preferences', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults to enabled, unmuted, 10s repeat, all categories on', () => {
    installWindow();
    const audio = new AudioManager();
    const prefs = audio.getState().preferences;
    expect(prefs.enabled).toBe(true);
    expect(prefs.muted).toBe(false);
    expect(prefs.repeatMs).toBe(10_000);
    expect(prefs.categories).toEqual({ order: true, registration: true, admin: true });
  });

  it('persists preferences and reloads them', () => {
    const { storage } = installWindow();
    const audio = new AudioManager();
    audio.setPreferences({ muted: true, repeatMs: 15_000, categories: { order: true, registration: false, admin: true } });
    expect(storage.dump()['luqma.platform.audio.v1']).toContain('"muted":true');

    const reloaded = new AudioManager();
    expect(reloaded.getState().preferences.muted).toBe(true);
    expect(reloaded.getState().preferences.repeatMs).toBe(15_000);
    expect(reloaded.getState().preferences.categories.registration).toBe(false);
    expect(reloaded.getState().preferences.categories.order).toBe(true); // untouched
  });

  it('clamps the repeat interval to 5–60 seconds', () => {
    installWindow();
    const audio = new AudioManager();
    audio.setPreferences({ repeatMs: 100 });
    expect(audio.getState().preferences.repeatMs).toBe(5_000);
    audio.setPreferences({ repeatMs: 999_999 });
    expect(audio.getState().preferences.repeatMs).toBe(60_000);
    audio.setPreferences({ repeatMs: Number.NaN });
    expect(audio.getState().preferences.repeatMs).toBe(10_000);
  });

  it('toggleMuted flips and persists', () => {
    installWindow();
    const audio = new AudioManager();
    expect(audio.toggleMuted()).toBe(true);
    expect(audio.getState().preferences.muted).toBe(true);
    expect(audio.toggleMuted()).toBe(false);
  });
});

// Gesture gate: MUST run before any test unlocks the shared module state.
describe('AudioManager — gesture gate & autoplay warning', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refuses to play before a real gesture and flags autoplay-blocked', () => {
    const { ctx } = installWindow();
    const audio = new AudioManager();
    expect(audio.playAlert('order')).toBe(false);
    expect(audio.getState().autoplayBlocked).toBe(true);
    expect(ctx.oscillatorCount).toBe(0); // absolutely no audio node created
  });

  it('unlock() on a still-suspended context marks autoplay blocked visibly', () => {
    installWindow();
    sharedCtx.state = 'suspended';
    const audio = new AudioManager();
    audio.unlock();
    expect(audio.getState().unlocked).toBe(true);
    expect(audio.getState().autoplayBlocked).toBe(true); // UI warning shown
    sharedCtx.state = 'running';
  });

  it('testSound unlocks via gesture semantics and plays once', () => {
    const { ctx } = installWindow();
    const audio = new AudioManager();
    const played = audio.testSound();
    expect(played).toBe(true);
    expect(ctx.oscillatorCount).toBeGreaterThan(0);
    expect(audio.isRinging()).toBe(false); // test sound never starts the alarm
  });
});

describe('AudioManager — alert playback & alarm repeat', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    sharedCtx.state = 'running';
    sharedCtx.oscillatorCount = 0;
    sharedCtx.resumeCount = 0;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('order alert plays and repeats every 10s until acknowledged', () => {
    const { ctx } = installWindow();
    const audio = new AudioManager();
    audio.unlock();

    expect(audio.playAlert('order')).toBe(true);
    expect(audio.isRinging()).toBe(true);
    const afterFirst = ctx.oscillatorCount;
    expect(afterFirst).toBeGreaterThan(0);

    // Repeat at the default 10s interval.
    vi.advanceTimersByTime(10_000);
    expect(ctx.oscillatorCount).toBeGreaterThan(afterFirst);
    const afterRepeat = ctx.oscillatorCount;

    vi.advanceTimersByTime(10_000);
    expect(ctx.oscillatorCount).toBeGreaterThan(afterRepeat);

    // Acknowledgment stops the loop.
    audio.stopRinging();
    expect(audio.isRinging()).toBe(false);
    const atStop = ctx.oscillatorCount;
    vi.advanceTimersByTime(30_000);
    expect(ctx.oscillatorCount).toBe(atStop);
  });

  it('honors a custom repeat interval (clamped)', () => {
    const { ctx } = installWindow();
    const audio = new AudioManager();
    audio.unlock();
    audio.setPreferences({ repeatMs: 5_000 });
    audio.playAlert('order');
    const baseline = ctx.oscillatorCount;
    vi.advanceTimersByTime(4_999);
    expect(ctx.oscillatorCount).toBe(baseline); // not yet
    vi.advanceTimersByTime(2);
    expect(ctx.oscillatorCount).toBeGreaterThan(baseline); // fired at 5s
    audio.stopRinging();
  });

  it('registration alerts are one-shots and never start the alarm', () => {
    const { ctx } = installWindow();
    const audio = new AudioManager();
    audio.unlock();
    expect(audio.playAlert('registration')).toBe(true);
    expect(audio.isRinging()).toBe(false);
    const after = ctx.oscillatorCount;
    vi.advanceTimersByTime(60_000);
    expect(ctx.oscillatorCount).toBe(after); // nothing repeats
  });

  it('admin alerts are one-shots and never start the alarm', () => {
    const { ctx } = installWindow();
    const audio = new AudioManager();
    audio.unlock();
    expect(audio.playAlert('admin')).toBe(true);
    expect(audio.isRinging()).toBe(false);
    const after = ctx.oscillatorCount;
    vi.advanceTimersByTime(60_000);
    expect(ctx.oscillatorCount).toBe(after);
  });

  it('muted / disabled / per-category switches block playback', () => {
    const { ctx } = installWindow();
    const audio = new AudioManager();
    audio.unlock();

    audio.setPreferences({ categories: { order: true, registration: false, admin: true } });
    expect(audio.playAlert('registration')).toBe(false);
    expect(audio.playAlert('order')).toBe(true);
    audio.stopRinging();

    audio.setPreferences({ muted: true });
    expect(audio.playAlert('order')).toBe(false);
    audio.setPreferences({ muted: false, enabled: false });
    expect(audio.playAlert('order')).toBe(false);
    expect(ctx.oscillatorCount).toBeGreaterThan(0); // only the earlier allowed play
  });

  it('muting while ringing stops the alarm immediately', () => {
    const { ctx } = installWindow();
    const audio = new AudioManager();
    audio.unlock();
    audio.playAlert('order');
    expect(audio.isRinging()).toBe(true);
    audio.setPreferences({ muted: true });
    expect(audio.isRinging()).toBe(false);
    const atStop = ctx.oscillatorCount;
    vi.advanceTimersByTime(30_000);
    expect(ctx.oscillatorCount).toBe(atStop);
  });

  it('only the sound-leader tab plays (one-sound-tab)', () => {
    const { ctx } = installWindow();
    const audio = new AudioManager();
    audio.unlock();
    audio.setSoundLeader(false);
    expect(audio.getState().canPlay).toBe(false);
    expect(audio.playAlert('order')).toBe(false);
    expect(ctx.oscillatorCount).toBe(0);

    // Losing leadership while ringing stops the alarm.
    audio.setSoundLeader(true);
    audio.playAlert('order');
    expect(audio.isRinging()).toBe(true);
    audio.setSoundLeader(false);
    expect(audio.isRinging()).toBe(false);
  });

  it('does not overlap alarm schedulers on repeated order alerts', () => {
    const { ctx } = installWindow();
    const audio = new AudioManager();
    audio.unlock();
    audio.playAlert('order');
    const sirenNodes = ctx.oscillatorCount; // nodes created by one siren
    audio.playAlert('order'); // replay siren, but never a second scheduler
    const afterBoth = ctx.oscillatorCount;
    vi.advanceTimersByTime(10_000);
    // Exactly ONE alarm tick fired (a second overlapping interval would
    // double the nodes).
    expect(ctx.oscillatorCount).toBe(afterBoth + sirenNodes);
    audio.stopRinging();
  });
});
