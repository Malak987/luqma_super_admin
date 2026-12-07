import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { useI18n } from '../../i18n/context';
import { orderMapsUrl, type Order } from './domain/order';

export function OrderLocation({ order }: { order: Order }) {
  const { t } = useI18n();
  const url = orderMapsUrl(order);
  const [code, setCode] = useState<{ url: string; image: string } | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let active = true;
    void QRCode.toDataURL(url, { width: 200, margin: 4, errorCorrectionLevel: 'M' }).then((image) => {
      if (active) setCode({ url, image });
    }).catch(() => { if (active) setFailedUrl(url); });
    return () => { active = false; };
  }, [url]);
  if (!url) return <p>{t('orders.missingLocation')}</p>;
  return (
    <div className="order-location" data-maps-url={url} data-qr-error={t('orders.qrError')}>
      {code?.url === url && <img width={160} height={160} src={code.image} alt={t('orders.location')} />}
      {failedUrl === url && <p>{t('orders.qrError')}</p>}
      <a href={url} target="_blank" rel="noreferrer">{t('orders.location')}</a>
    </div>
  );
}
