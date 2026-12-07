import { useCallback, useEffect, useRef, useState } from 'react';
import { MessageSquareText, RefreshCw, Star } from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { SectionCard } from '../../../components/ui/Panel';
import { useI18n } from '../../../i18n/context';
import { localeTag } from '../../../i18n/locale';
import { formatNumber, formatRating } from '../../../lib/format';
import { getStoreRatings } from '../api/store.api';
import {
  averageOfRatings,
  ratingDistribution,
  type StoreRating,
} from '../domain/storeRating';
import { useStore } from '../session/context';
import styles from './RestaurantRatingsCard.module.css';

const PAGE_SIZE = 10;

function Stars({ value, size = 14 }: { value: number; size?: number }) {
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
 * Customer ratings & comments for the Owner's own restaurant, loaded from
 * GET /api/Store/Ratings/{storeId} where the store id always comes from the
 * verified Login scope — another restaurant's ratings can never be shown.
 */
export function RestaurantRatingsCard() {
  const { t, locale } = useI18n();
  const { scope, store } = useStore();
  const [ratings, setRatings] = useState<StoreRating[]>([]);
  const [summaryAverage, setSummaryAverage] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const requestRef = useRef(0);

  const load = useCallback(
    async (nextPage: number, append: boolean) => {
      if (!scope) {
        return;
      }
      const requestId = ++requestRef.current;
      setLoading(true);
      setError(false);
      try {
        const result = await getStoreRatings(scope, nextPage, PAGE_SIZE);
        if (requestRef.current !== requestId) {
          return;
        }
        setRatings((current) => (append ? [...current, ...result.ratings] : result.ratings));
        setSummaryAverage(result.average);
        setPage(result.pageNumber);
        setTotalCount(result.totalCount);
        setHasNextPage(result.hasNextPage);
      } catch {
        if (requestRef.current === requestId) {
          setError(true);
        }
      } finally {
        if (requestRef.current === requestId) {
          setLoading(false);
        }
      }
    },
    [scope],
  );

  useEffect(() => {
    setRatings([]);
    setPage(1);
    setTotalCount(0);
    setHasNextPage(false);
    if (scope) {
      void load(1, false);
    }
  }, [load, scope]);

  if (!scope) {
    return null;
  }

  const average = summaryAverage ?? averageOfRatings(ratings) ?? store?.averageRating ?? null;
  const count = totalCount || (store?.ratingsCount ?? 0);
  const distribution = ratingDistribution(ratings);
  const maxBucket = Math.max(1, ...distribution.map((bucket) => bucket.count));

  return (
    <SectionCard
      title={t('store.ratingsTitle')}
      subtitle={t('store.ratingsSubtitle')}
      action={
        <Button
          variant="secondary"
          size="sm"
          loading={loading}
          icon={<RefreshCw size={14} strokeWidth={1.8} aria-hidden="true" />}
          onClick={() => void load(1, false)}
        >
          {t('orders.refresh')}
        </Button>
      }
    >
      {error ? (
        <div className={styles.state} role="alert">
          <p>{t('store.ratingsLoadError')}</p>
          <Button variant="secondary" size="sm" onClick={() => void load(1, false)}>
            {t('store.retry')}
          </Button>
        </div>
      ) : loading && ratings.length === 0 ? (
        <div className={styles.state} aria-busy="true">
          <p>{t('store.ratingsLoading')}</p>
        </div>
      ) : ratings.length === 0 && totalCount === 0 ? (
        <div className={styles.state}>
          <MessageSquareText size={22} strokeWidth={1.6} aria-hidden="true" />
          <p>{t('store.ratingsEmpty')}</p>
        </div>
      ) : (
        <div className={styles.layout}>
          <div className={styles.summary}>
            <span className={styles.average}>
              {average !== null ? formatRating(average, locale) : '—'}
            </span>
            {average !== null && <Stars value={average} size={18} />}
            <span className={styles.count}>
              {t('store.reviewsCount', { count: formatNumber(count, locale) })}
            </span>
            <div className={styles.distribution} aria-hidden="true">
              {distribution.map((bucket) => (
                <div className={styles.bucket} key={bucket.stars}>
                  <span className={styles.bucketLabel}>
                    {formatNumber(bucket.stars, locale)}
                    <Star size={11} strokeWidth={1.8} fill="currentColor" />
                  </span>
                  <span className={styles.bucketTrack}>
                    <span
                      className={styles.bucketFill}
                      style={{ width: `${Math.round((bucket.count / maxBucket) * 100)}%` }}
                    />
                  </span>
                  <span className={styles.bucketCount}>{formatNumber(bucket.count, locale)}</span>
                </div>
              ))}
            </div>
          </div>

          <ul className={styles.list}>
            {ratings.map((rating) => (
              <li className={styles.item} key={rating.id}>
                <div className={styles.itemHead}>
                  <Stars value={rating.rating} />
                  <span className={styles.author} dir="auto">
                    {rating.authorName ?? t('store.ratingsAnonymous')}
                  </span>
                  {rating.createdAt && (
                    <time className={styles.date} dateTime={rating.createdAt}>
                      {new Intl.DateTimeFormat(localeTag(locale), { dateStyle: 'medium' }).format(
                        new Date(rating.createdAt),
                      )}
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

          {hasNextPage && (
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
        </div>
      )}
    </SectionCard>
  );
}
