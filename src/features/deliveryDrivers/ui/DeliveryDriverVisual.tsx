import { useI18n } from '../../../i18n/context';
import { cx } from '../../../lib/cx';
import styles from './DeliveryDriverVisual.module.css';

interface DeliveryDriverVisualProps {
  isActive?: boolean;
  size?: 'sm' | 'md' | 'lg';
  decorative?: boolean;
  className?: string;
}

/**
 * Sleek Luqma delivery scooter SVG illustration representing a delivery driver:
 * - Active: burgundy & gold scooter with rear thermal delivery box, warm
 *   headlight beam, and motion wind lines along the road track.
 * - Inactive: muted stone/grayscale parked scooter with headlight off and
 *   kickstand down.
 */
export function DeliveryDriverVisual({
  isActive = true,
  size = 'md',
  decorative = false,
  className,
}: DeliveryDriverVisualProps) {
  const { t } = useI18n();
  const ariaLabel = isActive
    ? t('deliveryDrivers.visualAriaActive')
    : t('deliveryDrivers.visualAriaInactive');

  return (
    <div
      className={cx(
        styles.root,
        styles[`size_${size}`],
        isActive ? styles.active : styles.inactive,
        className,
      )}
      data-driver-active={isActive ? 'true' : 'false'}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : ariaLabel}
      aria-hidden={decorative ? true : undefined}
    >
      <svg
        className={styles.svg}
        viewBox="0 0 220 120"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        {/* Ground shadow & road track */}
        <ellipse cx={112} cy={99} rx={62} ry={5} className={styles.groundShadow} />
        <line x1={16} y1={100} x2={204} y2={100} className={styles.roadLine} />
        {size !== 'sm' && (
          <line x1={28} y1={108} x2={192} y2={108} className={styles.roadDash} />
        )}

        {/* Active speed lines & headlight beam */}
        {isActive && size !== 'sm' && (
          <>
            <g className={styles.motionLines}>
              <line x1={16} y1={35} x2={34} y2={35} className={styles.windLine} />
              <line x1={10} y1={46} x2={32} y2={46} className={styles.windLineAccent} />
              <line x1={20} y1={57} x2={35} y2={57} className={styles.windLine} />
            </g>
            <path d="M164 46 L206 33 L206 67 L164 55 Z" className={styles.headlightBeam} />
          </>
        )}

        {/* Scooter assembly */}
        <g className={styles.scooterGroup}>
          {/* Kickstand when inactive (parked) */}
          {!isActive && (
            <path
              d="M107 82 L98 98 L104 98"
              className={styles.kickstand}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Exhaust */}
          <rect x={44} y={80} width={22} height={6} rx={3} className={styles.metalDark} />

          {/* Rear & front wheels */}
          <g className={styles.wheel}>
            <circle cx={68} cy={83} r={16} className={styles.tire} />
            <circle cx={68} cy={83} r={9.5} className={styles.rim} />
            <line x1={68} y1={74} x2={68} y2={92} className={styles.spoke} />
            <line x1={59} y1={83} x2={77} y2={83} className={styles.spoke} />
            <circle cx={68} cy={83} r={3.4} className={styles.hub} />
          </g>

          <g className={styles.wheel}>
            <circle cx={158} cy={83} r={16} className={styles.tire} />
            <circle cx={158} cy={83} r={9.5} className={styles.rim} />
            <line x1={158} y1={74} x2={158} y2={92} className={styles.spoke} />
            <line x1={149} y1={83} x2={167} y2={83} className={styles.spoke} />
            <circle cx={158} cy={83} r={3.4} className={styles.hub} />
          </g>

          {/* Front fork & steering stem */}
          <line x1={145} y1={43} x2={158} y2={83} className={styles.fork} />
          <path d="M142 69 C150 60, 166 60, 174 70" className={styles.fender} />

          {/* Floorboard & step-through frame */}
          <path
            d="M95 82 L135 82 L143 56 L133 56 L127 74 L98 74 Z"
            className={styles.chassisDark}
          />

          {/* Rear side cowl */}
          <path
            d="M49 77 C50 61, 64 56, 86 56 L112 56 L104 82 L85 82 C85 70, 77 63, 68 63 C59 63, 52 69, 49 77 Z"
            className={styles.bodyPrimary}
          />
          <line x1={61} y1={65} x2={98} y2={65} className={styles.bodyAccentLine} />

          {/* Front nose shield */}
          <path
            d="M135 43 C146 43, 158 51, 163 66 L146 66 L138 78 L130 78 L138 51 Z"
            className={styles.bodyPrimary}
          />

          {/* Windshield, handlebars & headlight */}
          <path d="M144 26 C152 30, 154 37, 151 44" className={styles.windshield} />
          <line x1={134} y1={37} x2={147} y2={37} className={styles.handlebar} />
          <circle cx={133} cy={37} r={3} className={styles.metalDark} />
          <ellipse cx={160} cy={50} rx={5.5} ry={4.5} className={styles.headlight} />

          {/* Rider saddle seat */}
          <path
            d="M85 55 C94 49, 115 49, 122 55 C122 59, 116 61, 103 61 C91 61, 85 59, 85 55 Z"
            className={styles.seatLeather}
          />

          {/* Rear rack & Luqma insulated delivery box */}
          <line x1={48} y1={56} x2={85} y2={56} className={styles.rack} />
          <line x1={60} y1={56} x2={65} y2={63} className={styles.rack} />

          <rect x={41} y={24} width={44} height={31} rx={6} className={styles.boxBody} />
          <rect x={40} y={21} width={46} height={8} rx={4} className={styles.boxLid} />
          <rect x={45} y={37} width={36} height={4.5} rx={2.25} className={styles.boxStripe} />
          <rect x={59} y={27} width={8} height={5} rx={1.5} className={styles.boxClasp} />
        </g>
      </svg>
    </div>
  );
}
