import { useEffect, useRef, useState } from 'react';

/**
 * Deploy-version watchdog.
 *
 * A dashboard tab keeps running the JS bundle it was loaded with until
 * it reloads — after a new deploy that means stale code (and stale
 * bugs) can keep "happening" in an old tab. `version.json` is generated
 * at build time with the commit SHA (see scripts/gen-version.mjs) and
 * served with must-revalidate caching, so polling it lets an open tab
 * detect a newer deploy and prompt a reload.
 */

const VERSION_URL = '/version.json';
const POLL_MS = 60_000;

export interface VersionPollResult {
  baseline: string | null;
  stale: boolean;
}

/**
 * Pure poll evaluation: the first observed SHA becomes the baseline
 * (the build this tab was served with); a later, different SHA means a
 * newer deploy is live. Empty/missing SHAs never mark the tab stale.
 */
export function evaluateVersionPoll(baseline: string | null, remoteSha: string | null): VersionPollResult {
  if (remoteSha === null || remoteSha === '') return { baseline, stale: false };
  if (baseline === null) return { baseline: remoteSha, stale: false };
  return { baseline, stale: baseline !== remoteSha };
}

async function fetchRemoteSha(): Promise<string | null> {
  const response = await fetch(VERSION_URL, {
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) return null;
  const data = (await response.json()) as { sha?: unknown };
  return typeof data.sha === 'string' && data.sha.trim() !== '' ? data.sha : null;
}

/**
 * Polls `/version.json` (on mount, every minute, and whenever the tab
 * becomes visible again) and reports when the served build differs
 * from the one this tab loaded. Network failures are ignored — the
 * next poll retries.
 */
export function useDeployVersion(): { hasNewVersion: boolean } {
  const baselineRef = useRef<string | null>(null);
  const [hasNewVersion, setHasNewVersion] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    let cancelled = false;

    const check = async (): Promise<void> => {
      try {
        const remoteSha = await fetchRemoteSha();
        if (cancelled) return;
        const result = evaluateVersionPoll(baselineRef.current, remoteSha);
        baselineRef.current = result.baseline;
        if (result.stale) setHasNewVersion(true);
      } catch {
        /* offline or transient — the next poll retries */
      }
    };

    void check();
    const intervalId = window.setInterval(() => {
      void check();
    }, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return { hasNewVersion };
}
