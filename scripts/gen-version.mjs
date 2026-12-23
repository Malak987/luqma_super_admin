/**
 * Writes `public/version.json` with the build's commit SHA.
 *
 * Runs automatically before `dev` and `build` (npm pre-scripts). The
 * file is served statically at `/version.json` (always revalidated —
 * see vercel.json) so an already-open dashboard tab can detect that a
 * newer deploy exists and prompt a reload instead of silently running
 * a stale bundle. The generated file is git-ignored.
 */
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function resolveSha() {
  const fromEnv = process.env.VERCEL_GIT_COMMIT_SHA;
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim();
  try {
    const out = execSync('git rev-parse HEAD', {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const sha = out.toString().trim();
    if (sha !== '') return sha;
  } catch {
    /* not a git checkout — fall through */
  }
  return 'unknown';
}

const payload = { sha: resolveSha(), builtAt: new Date().toISOString() };
mkdirSync(join(root, 'public'), { recursive: true });
writeFileSync(join(root, 'public', 'version.json'), `${JSON.stringify(payload, null, 2)}\n`);
console.log(`[version] public/version.json -> sha ${payload.sha.slice(0, 12)}`);
