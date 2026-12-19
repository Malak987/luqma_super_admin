/**
 * Loud new-order alert sound, synthesized with WebAudio (no audio assets).
 * Browsers only allow audio after a user gesture, so the context is
 * unlocked on the first pointer/key interaction and resumed on every play.
 */

let sharedContext: AudioContext | null = null;
let unlocked = false;

function getContext(): AudioContext | null {
  try {
    if (!sharedContext) {
      const Ctor =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      sharedContext = new Ctor();
    }
    return sharedContext;
  } catch {
    return null;
  }
}

/** Call from any user gesture so later programmatic alerts can play. */
export function unlockAlertAudio(): void {
  const context = getContext();
  if (!context) return;
  if (context.state === 'suspended') {
    void context.resume().catch(() => undefined);
  }
  unlocked = true;
}

export function isAlertAudioUnlocked(): boolean {
  return unlocked;
}

function beep(context: AudioContext, startAt: number, frequency: number, duration = 0.22): void {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  oscillator.type = 'square';
  oscillator.frequency.setValueAtTime(frequency, startAt);
  // Strong, attention-grabbing volume with a fast attack and clean release.
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(0.5, startAt + 0.02);
  gain.gain.setValueAtTime(0.5, startAt + duration - 0.05);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(startAt);
  oscillator.stop(startAt + duration + 0.05);
}

/**
 * Plays the new-order siren: two rounds of alternating high beeps.
 * Returns false when audio is unavailable/locked so callers can fall back
 * to visual alerts only.
 */
export function playNewOrderSound(): boolean {
  const context = getContext();
  if (!context) return false;
  try {
    if (context.state === 'suspended') {
      void context.resume().catch(() => undefined);
      if (!unlocked) return false;
    }
    const start = context.currentTime + 0.05;
    const pattern: [number, number][] = [
      [0, 988],
      [0.28, 1319],
      [0.56, 988],
      [0.84, 1319],
      [1.3, 988],
      [1.58, 1319],
      [1.86, 988],
      [2.14, 1568],
    ];
    for (const [offset, frequency] of pattern) {
      beep(context, start + offset, frequency);
    }
    return true;
  } catch {
    return false;
  }
}

/** Shorter, softer chirp for secondary alerts (e.g. order became Ready). */
export function playReadySound(): boolean {
  const context = getContext();
  if (!context) return false;
  try {
    if (context.state === 'suspended') {
      void context.resume().catch(() => undefined);
      if (!unlocked) return false;
    }
    const start = context.currentTime + 0.05;
    beep(context, start, 880, 0.16);
    beep(context, start + 0.2, 1175, 0.2);
    return true;
  } catch {
    return false;
  }
}

/**
 * Distinct one-shot for new customer registrations / approval events —
 * deliberately different from the order siren and never repeating, so a
 * registration can never start the continuous order alarm.
 */
export function playRegistrationSound(): boolean {
  const context = getContext();
  if (!context) return false;
  try {
    if (context.state === 'suspended') {
      void context.resume().catch(() => undefined);
      if (!unlocked) return false;
    }
    const start = context.currentTime + 0.05;
    beep(context, start, 659, 0.18);
    beep(context, start + 0.22, 880, 0.24);
    return true;
  } catch {
    return false;
  }
}

/** Distinct one-shot for important administrative events (low triple). */
export function playAdminSound(): boolean {
  const context = getContext();
  if (!context) return false;
  try {
    if (context.state === 'suspended') {
      void context.resume().catch(() => undefined);
      if (!unlocked) return false;
    }
    const start = context.currentTime + 0.05;
    beep(context, start, 523, 0.16);
    beep(context, start + 0.2, 523, 0.16);
    beep(context, start + 0.4, 784, 0.26);
    return true;
  } catch {
    return false;
  }
}

/** True when the WebAudio context exists but is still blocked by autoplay. */
export function isAlertAudioBlocked(): boolean {
  const context = sharedContext;
  if (!context) return false;
  return context.state === 'suspended' && unlocked;
}
