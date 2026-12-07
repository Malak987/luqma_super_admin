import { Users } from 'lucide-react';
import { useI18n } from '../../../i18n/context';
import { cx } from '../../../lib/cx';
import { formatNumber } from '../../../lib/format';
import { TABLE_TIER_LABEL_KEY, getTableSeatingTier } from '../domain/tableSeating';
import styles from './TableVisual.module.css';

interface TableVisualProps {
  capacity: number;
  isActive?: boolean;
  size?: 'sm' | 'md' | 'lg';
  decorative?: boolean;
  className?: string;
}

function SofaTop({
  x,
  width,
  dividers,
}: {
  x: number;
  width: number;
  dividers: number[];
}) {
  const armW = 9;
  const cushionX = x + armW;
  const cushionW = width - armW * 2;
  return (
    <g className={styles.seatGroup}>
      <rect
        x={x}
        y={12}
        width={width}
        height={13}
        rx={6.5}
        className={styles.seatBack}
      />
      <rect
        x={x}
        y={17}
        width={armW}
        height={22}
        rx={4.5}
        className={styles.seatBack}
      />
      <rect
        x={x + width - armW}
        y={17}
        width={armW}
        height={22}
        rx={4.5}
        className={styles.seatBack}
      />
      <rect
        x={cushionX}
        y={23}
        width={cushionW}
        height={16}
        rx={5}
        className={styles.seatCushion}
      />
      {dividers.map((dx) => (
        <line
          key={dx}
          x1={dx}
          y1={24.5}
          x2={dx}
          y2={37.5}
          className={styles.seatStitch}
        />
      ))}
    </g>
  );
}

function SofaBottom({
  x,
  width,
  dividers,
}: {
  x: number;
  width: number;
  dividers: number[];
}) {
  const armW = 9;
  const cushionX = x + armW;
  const cushionW = width - armW * 2;
  return (
    <g className={styles.seatGroup}>
      <rect
        x={x}
        y={107}
        width={width}
        height={13}
        rx={6.5}
        className={styles.seatBack}
      />
      <rect
        x={x}
        y={93}
        width={armW}
        height={22}
        rx={4.5}
        className={styles.seatBack}
      />
      <rect
        x={x + width - armW}
        y={93}
        width={armW}
        height={22}
        rx={4.5}
        className={styles.seatBack}
      />
      <rect
        x={cushionX}
        y={93}
        width={cushionW}
        height={16}
        rx={5}
        className={styles.seatCushion}
      />
      {dividers.map((dx) => (
        <line
          key={dx}
          x1={dx}
          y1={94.5}
          x2={dx}
          y2={107.5}
          className={styles.seatStitch}
        />
      ))}
    </g>
  );
}

function ChairVertical({ cx, side }: { cx: number; side: 'top' | 'bottom' }) {
  if (side === 'top') {
    return (
      <g className={styles.seatGroup}>
        <rect x={cx - 19} y={13} width={38} height={9.5} rx={4.75} className={styles.seatBack} />
        <rect x={cx - 15} y={20} width={30} height={15} rx={5.5} className={styles.seatCushion} />
      </g>
    );
  }
  return (
    <g className={styles.seatGroup}>
      <rect x={cx - 19} y={109} width={38} height={9.5} rx={4.75} className={styles.seatBack} />
      <rect x={cx - 15} y={96} width={30} height={15} rx={5.5} className={styles.seatCushion} />
    </g>
  );
}

function ChairHorizontal({ side, offsetX = 0 }: { side: 'left' | 'right'; offsetX?: number }) {
  if (side === 'left') {
    return (
      <g className={styles.seatGroup}>
        <rect
          x={46 - offsetX}
          y={46}
          width={11}
          height={40}
          rx={5.5}
          className={styles.seatBack}
        />
        <rect
          x={55 - offsetX}
          y={50}
          width={18}
          height={32}
          rx={6}
          className={styles.seatCushion}
        />
      </g>
    );
  }
  return (
    <g className={styles.seatGroup}>
      <rect
        x={163 + offsetX}
        y={46}
        width={11}
        height={40}
        rx={5.5}
        className={styles.seatBack}
      />
      <rect
        x={147 + offsetX}
        y={50}
        width={18}
        height={32}
        rx={6}
        className={styles.seatCushion}
      />
    </g>
  );
}

/**
 * Top-down architectural SVG illustration of a restaurant table whose seating
 * arrangement adapts automatically to `capacity`:
 * - 1–2: small bistro table with 1 or 2 chairs
 * - 3–4: rectangular table with a plush booth sofa + 1–2 chairs
 * - 5–6: long dining table with two opposing plush sofas (double booth)
 * - 7+: extended banquet table with two long sofas, two end chairs, and an exact seat count badge
 */
export function TableVisual({
  capacity,
  isActive = true,
  size = 'md',
  decorative = false,
  className,
}: TableVisualProps) {
  const { t, locale } = useI18n();
  const safeCapacity = Number.isFinite(capacity) ? Math.max(1, Math.floor(capacity)) : 1;
  const tier = getTableSeatingTier(safeCapacity);
  const formattedCount = formatNumber(safeCapacity, locale);
  const tierLabel = t(TABLE_TIER_LABEL_KEY[tier]);
  const ariaLabel = t('tables.visualAria', { tier: tierLabel, count: formattedCount });

  return (
    <div
      className={cx(
        styles.root,
        styles[`size_${size}`],
        isActive ? styles.active : styles.inactive,
        className,
      )}
      data-tier={tier}
      data-active={isActive ? 'true' : 'false'}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : ariaLabel}
      aria-hidden={decorative ? true : undefined}
    >
      <svg
        className={styles.svg}
        viewBox="0 0 220 132"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        {tier === 'chairs' && (
          <>
            {safeCapacity === 1 ? (
              <ChairVertical cx={110} side="top" />
            ) : (
              <>
                <ChairHorizontal side="left" />
                <ChairHorizontal side="right" />
              </>
            )}
            <g className={styles.tableGroup}>
              <circle
                cx={110}
                cy={safeCapacity === 1 ? 72 : 66}
                r={28}
                className={styles.tableSurface}
              />
              <circle
                cx={110}
                cy={safeCapacity === 1 ? 72 : 66}
                r={21.5}
                className={styles.tableInner}
              />
              <circle
                cx={110}
                cy={safeCapacity === 1 ? 72 : 66}
                r={5}
                className={styles.tableCenter}
              />
            </g>
          </>
        )}

        {tier === 'booth' && (
          <>
            <SofaTop x={52} width={116} dividers={[110]} />
            {safeCapacity === 3 ? (
              <ChairVertical cx={110} side="bottom" />
            ) : (
              <>
                <ChairVertical cx={85} side="bottom" />
                <ChairVertical cx={135} side="bottom" />
              </>
            )}
            <g className={styles.tableGroup}>
              <rect x={56} y={46} width={108} height={44} rx={10} className={styles.tableSurface} />
              <rect x={62} y={52} width={96} height={32} rx={6} className={styles.tableInner} />
              <line x1={94} y1={68} x2={126} y2={68} className={styles.tableRunner} />
            </g>
          </>
        )}

        {tier === 'doubleBooth' && (
          <>
            <SofaTop x={36} width={148} dividers={[88, 132]} />
            {safeCapacity === 5 ? (
              <SofaBottom x={56} width={108} dividers={[110]} />
            ) : (
              <SofaBottom x={36} width={148} dividers={[88, 132]} />
            )}
            <g className={styles.tableGroup}>
              <rect x={40} y={45} width={140} height={42} rx={10} className={styles.tableSurface} />
              <rect x={46} y={51} width={128} height={30} rx={6} className={styles.tableInner} />
              <line x1={82} y1={66} x2={138} y2={66} className={styles.tableRunner} />
            </g>
          </>
        )}

        {tier === 'banquet' && (
          <>
            <SofaTop x={40} width={140} dividers={[80, 110, 140]} />
            <SofaBottom x={40} width={140} dividers={[80, 110, 140]} />
            <ChairHorizontal side="left" offsetX={34} />
            <ChairHorizontal side="right" offsetX={34} />
            <g className={styles.tableGroup}>
              <rect x={44} y={44} width={132} height={44} rx={10} className={styles.tableSurface} />
              <rect x={50} y={50} width={120} height={32} rx={6} className={styles.tableInner} />
            </g>
          </>
        )}
      </svg>

      {tier === 'banquet' && size !== 'sm' && (
        <span className={styles.banquetBadge} aria-hidden="true">
          <Users size={11} strokeWidth={2.2} />
          <span>{formattedCount}</span>
        </span>
      )}
    </div>
  );
}
