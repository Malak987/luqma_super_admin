import { useEffect, useState, type ImgHTMLAttributes, type ReactNode } from 'react';
import { assetVerdict, isProbeableAsset, probeAsset } from '../../lib/assetProbe';

/**
 * Image that avoids broken-image glyphs and minimizes console noise
 * from dead backend assets (see `assetProbe` for the full strategy):
 * probeable legacy paths render only after a cached HEAD verdict;
 * other URLs render directly and swap to `fallback` if the file turns
 * out to be missing after all.
 */
interface SafeImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src: string;
  /** Shown while probing and when the asset is missing. */
  fallback?: ReactNode;
}

export function SafeImage({ src, fallback = null, alt = '', ...rest }: SafeImageProps) {
  const special = src.startsWith('data:') || src.startsWith('blob:');
  const probeable = !special && isProbeableAsset(src);
  const [ok, setOk] = useState<boolean | null>(() =>
    special || !probeable ? true : (assetVerdict(src) ?? null),
  );

  useEffect(() => {
    if (!probeable) {
      setOk(true);
      return;
    }
    let alive = true;
    void probeAsset(src).then((good) => {
      if (alive) setOk(good);
    });
    return () => {
      alive = false;
    };
  }, [src, probeable]);

  if (ok !== true) return <>{fallback}</>;
  return (
    <img
      src={src}
      alt={alt}
      {...rest}
      onError={(event) => {
        // Non-probed path turned out dead: swap to the fallback and
        // remember the verdict for the rest of the session.
        setOk(false);
        rest.onError?.(event);
      }}
    />
  );
}
