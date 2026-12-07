import QRCode from 'qrcode';

export function printOrderElement(element: HTMLElement, layout: 'invoice' | 'ticket' = 'invoice'): void {
  const frame = document.createElement('iframe');
  frame.title = 'Luqma print';
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
  document.body.append(frame);
  const target = frame.contentDocument;
  if (!target) { frame.remove(); return; }
  target.open();
  target.write('<!doctype html><html><head><title>Luqma</title></head><body></body></html>');
  target.close();
  const style = target.createElement('style');
  style.textContent = `
    @page { size: ${layout === 'ticket' ? '80mm 297mm' : 'A4'}; margin: ${layout === 'ticket' ? '4mm' : '16mm'}; }
    body { font-family: Arial,sans-serif; color: #111; background: white; font-size: ${layout === 'ticket' ? '11pt' : '10pt'}; line-height: 1.6; }
    article { --border: #ccc; color: #111; overflow-wrap: anywhere; }
    table { width: 100%; border-collapse: collapse; }
    td,th { padding: 8px 4px; text-align: start; border-bottom: 1px solid #ccc; }
    tr,.ticket-items li,.receipt-notes { break-inside: avoid; }
    .receipt-heading,.receipt-parties { display: flex; justify-content: space-between; gap: 20px; }
    [data-layout=ticket] .receipt-heading,[data-layout=ticket] .receipt-parties { display: block; }
    .receipt-number { font-size: 24pt; }
    .receipt-totals > div { display:flex; justify-content:space-between; gap: 15px; }
    .receipt-total { border-top: 2px solid #111; font-weight: bold; font-size: 16pt; }
    .ticket-items { list-style:none; padding:0; }
    .ticket-items li { padding:12px 0; border-bottom: 1px dashed #888; }
    .ticket-items strong { font-size: 15pt; }
    .order-location { text-align: center; margin-top: 18px; break-inside:avoid; }
    .order-location img { display:block; margin:auto; }
    a { color: #111; }
  `;
  target.head.append(style);
  const content = element.cloneNode(true) as HTMLElement;
  content.removeAttribute('hidden');
  target.body.append(content);
  const prepare = async () => {
    for (const location of target.querySelectorAll<HTMLElement>('[data-maps-url]')) {
      const url = location.dataset.mapsUrl;
      if (!url) continue;
      try {
        const image = target.createElement('img');
        image.src = await QRCode.toDataURL(url, { width: 200, margin: 4, errorCorrectionLevel: 'M' });
        image.width = 160;
        image.height = 160;
        location.querySelectorAll('img').forEach((previous) => previous.remove());
        location.prepend(image);
      } catch {
        const error = target.createElement('p');
        error.textContent = location.dataset.qrError ?? '';
        location.append(error);
      }
    }
    await Promise.all(Array.from(target.images).map((image) => image.decode().catch(() => undefined)));
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
    window.setTimeout(() => frame.remove(), 60_000);
  };
  void prepare();
}
