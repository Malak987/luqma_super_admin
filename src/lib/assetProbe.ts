/**
 * Existence handling for backend asset URLs.
 *
 * The backend references some assets that no longer exist on disk
 * (seeded `/icons/...` and `/images/...` files). Handing a dead URL to
 * an <img> tag makes the browser print a red "Failed to load resource:
 * 404" console error on EVERY mount — with a store logo in the sidebar
 * that is one scary line per page, and it looks like an attack.
 *
 * Strategy per path family (verified live against the API):
 * - Legacy seeded paths (`/images/`, `/icons/`): CORS-enabled, so they
 *   are probed once per session with fetch HEAD and the verdict is
 *   cached — a dead asset costs at most one console line per session
 *   instead of one per page, and never renders a broken-image glyph.
 * - Uploaded files (`/uploads/...`): served WITHOUT CORS headers, so a
 *   fetch probe would fail (and spam CORS errors) even for files that
 *   exist. These render directly; almost all of them exist because they
 *   arrived through the upload pipeline, and the rare dead one swaps
 *   to the fallback via the img error event.
 */
const verdicts = new Map<string, boolean>();
const probes = new Map<string, Promise<boolean>>();

export function isProbeableAsset(url: string): boolean {
  try {
    const { pathname } = new URL(url, 'https://placeholder.invalid');
    return pathname.startsWith('/images/') || pathname.startsWith('/icons/');
  } catch {
    return false;
  }
}

export function probeAsset(url: string): Promise<boolean> {
  const cached = verdicts.get(url);
  if (cached !== undefined) return Promise.resolve(cached);
  let probe = probes.get(url);
  if (!probe) {
    probe = fetch(url, { method: 'HEAD' })
      .then((res) => {
        verdicts.set(url, res.ok);
        return res.ok;
      })
      .catch(() => {
        verdicts.set(url, false);
        return false;
      });
    probes.set(url, probe);
  }
  return probe;
}

export function assetVerdict(url: string): boolean | undefined {
  return verdicts.get(url);
}
