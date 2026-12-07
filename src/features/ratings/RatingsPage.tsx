import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MessageSquareText, RefreshCw, Star } from 'lucide-react';
import { useI18n } from '../../i18n/context';
import { localeTag } from '../../i18n/locale';
import { formatNumber, formatRating } from '../../lib/format';
import { Button } from '../../components/ui/Button';
import { Badge, SegmentedControl } from '../../components/ui/Primitives';
import { EmptyState, PageHeader, Panel } from '../../components/ui/Panel';
import { getStoreRatings } from '../store/api/store.api';
import {
  averageOfRatings,
  ratingDistribution,
  type StoreRating,
} from '../store/domain/storeRating';
import { getStoreName } from '../store/domain/store';
import { useStore } from '../store/session/context';
import styles from './RatingsPage.module.css';

const PAGE_SIZE = 10;
type StarFilter = 'all' | '5' | '4' | '3' | '2' | '1';

function Stars({ value, size = 15 }: { value: number; size?: number }) {
  return (
    <span className={styles.stars} role="img" aria-label={`${value} / 5`}>
      {[1, 2, 3, 4, 5].map((star) => (
        <Star
          key={star}
          size={size}
          strokeWidth={1.8}
          fill={value >= star - 0.25 ? 'currentColor' : 'none'}
          aria-hidden="true"
        />
      ))}
    </span>
  );
}

/**
 * Dedicated ratings & reviews page for the Owner's own restaurant.
 * Data comes exclusively from GET /api/Store/Ratings/{verified storeId};
 * the summary average/count are taken from the API payload itself so a new
 * rating is reflected immediately (never from a login-time cached snapshot).
 */
export default function RatingsPage() {
  const { scope } = useStore();
  return <RatingsContent key={scope ? `${scope.ownerId}:${scope.storeId}` : 'unverified'} />;
}

function RatingsContent() {
  const { t, locale } = useI18n();
  const { scope, store } = useStore();
  const [ratings, setRatings] = useState<StoreRating[]>([]);
  const [summaryAverage, setSummaryAverage] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [starFilter, setStarFilter] = useState<StarFilter>('all');
  const requestRef = useRef(0);

  const load = useCallback(
    async (nextPage: number, append: boolean) => {
      if (!scope) return;
      const requestId = ++requestRef.current;
      setLoading(true);
      setError(false);
      try {
        const result = await getStoreRatings(scope, nextPage, PAGE_SIZE);
        if (requestRef.current !== requestId) return;
        setRatings((current) => (append ? [...current, ...result.ratings] : result.ratings));
        setSummaryAverage(result.average);
        setPage(result.pageNumber);
        setTotalCount(result.totalCount);
        setHasNextPage(result.hasNextPage);
      } catch {
        if (requestRef.current === requestId) setError(true);
      } finally {
        if (requestRef.current === requestId) setLoading(false);
      }
    },
    [scope],
  );

  useEffect(() => {
    if (scope) void load(1, false);
  }, [load, scope]);

  const average = summaryAverage ?? averageOfRatings(ratings);
  const distribution = useMemo(() => ratingDistribution(ratings), [ratings]);
  const maxBucket = Math.max(1, ...distribution.map((bucket) => bucket.count));
  const visible = useMemo(
    () =>
      starFilter === 'all'
        ? ratings
        : ratings.filter((rating) => Math.round(rating.rating) === Number(starFilter)),
    [ratings, starFilter],
  );
  const storeName = store ? getStoreName(store, locale) : null;

  return (
    <div>
      <PageHeader
        eyebrow={t('orders.eyebrow')}
        title={t('store.ratingsTitle')}
        description={t('ratings.pageSubtitle')}
        meta={storeName ? <Badge tone="accent">{storeName}</Badge> : undefined}
        actions={
          <Button
            variant="secondary"
            loading={loading}
            icon={<RefreshCw size={15} strokeWidth={1.8} aria-hidden="true" />}
            onClick={() => void load(1, false)}
          >
            {t('orders.refresh')}
          </Button>
        }
      />

      <div className={styles.summaryGrid}>
        <Panel className={styles.averageCard}>
          <span className={styles.averageValue}>
            {average !== null ? formatRating(average, locale) : '—'}
          </span>
          {average !== null && <Stars value={average} size={20} />}
          <span className={styles.averageCount}>
            {t('store.reviewsCount', { count: formatNumber(totalCount, locale) })}
          </span>
        </Panel>

        <Panel className={styles.distributionCard}>
          {distribution.map((bucket) => (
            <button
              key={bucket.stars}
              type="button"
              className={styles.bucketRow}
              data-active={starFilter === String(bucket.stars) || undefined}
              onClick={() =>
                setStarFilter(
                  starFilter === String(bucket.stars) ? 'all' : (String(bucket.stars) as StarFilter),
                )
              }
            >
              <span className={styles.bucketLabel}>
                {formatNumber(bucket.stars, locale)}
                <Star size={12} strokeWidth={1.8} fill="currentColor" aria-hidden="true" />
              </span>
              <span className={styles.bucketTrack}>
                <span
                  className={styles.bucketFill}
                  style={{ width: `${Math.round((bucket.count / maxBucket) * 100)}%` }}
                />
              </span>
              <span className={styles.bucketCount}>{formatNumber(bucket.count, locale)}</span>
            </button>
          ))}
        </Panel>
      </div>

      <div className={styles.filterRow}>
        <SegmentedControl
          ariaLabel={t('ratings.filterByStars')}
          value={starFilter}
          onChange={(value) => setStarFilter(value as StarFilter)}
          options={[
            { value: 'all', label: t('ratings.allStars') },
            ...[5, 4, 3, 2, 1].map((stars) => ({
              value: String(stars),
              label: `${formatNumber(stars, locale)} ★`,
            })),
          ]}
        />
      </div>

      <Panel padded={false} className={styles.listCard}>
        {error ? (
          <EmptyState
            icon={<MessageSquareText size={22} aria-hidden="true" />}
            title={t('store.ratingsLoadError')}
            body=""
            action={
              <Button variant="secondary" size="sm" onClick={() => void load(1, false)}>
                {t('store.retry')}
              </Button>
            }
          />
        ) : loading && ratings.length === 0 ? (
          <div className={styles.loading} aria-busy="true">
            {[0, 1, 2].map((slot) => (
              <div className={styles.skeleton} key={slot} />
            ))}
            <span className="sr-only">{t('store.ratingsLoading')}</span>
          </div>
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<MessageSquareText size={22} aria-hidden="true" />}
            title={t('store.ratingsEmpty')}
            body=""
          />
        ) : (
          <ul className={styles.list}>
            {visible.map((rating) => (
              <li className={styles.item} key={rating.id}>
                <div className={styles.itemHead}>
                  <span className={styles.avatar} aria-hidden="true">
                    {(rating.authorName ?? 'L').charAt(0).toUpperCase()}
                  </span>
                  <div className={styles.itemMeta}>
                    <span className={styles.author} dir="auto">
                      {rating.authorName ?? t('store.ratingsAnonymous')}
                    </span>
                    <Stars value={rating.rating} />
                  </div>
                  {rating.createdAt && (
                    <time className={styles.date} dateTime={rating.createdAt}>
                      {new Intl.DateTimeFormat(localeTag(locale), {
                        dateStyle: 'medium',
                      }).format(new Date(rating.createdAt))}
                    </time>
                  )}
                </div>
                {rating.comment ? (
                  <p className={styles.comment} dir="auto">
                    {rating.comment}
                  </p>
                ) : (
                  <p className={styles.noComment}>{t('store.ratingsNoComment')}</p>
                )}
              </li>
            ))}
          </ul>
        )}

        {hasNextPage && starFilter === 'all' && (
          <div className={styles.more}>
            <Button
              variant="secondary"
              size="sm"
              loading={loading}
              onClick={() => void load(page + 1, true)}
            >
              {t('store.ratingsLoadMore')}
            </Button>
          </div>
        )}
      </Panel>
    </div>
  );
}
