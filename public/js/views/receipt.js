// #/receipt/<sale id>: the receipt of a sale, to send on the customer's WhatsApp (as
// text) or to print / save as a PDF (the phone's "Print" menu). Built only from the
// rows already on the phone, so it also works offline. A sale paid into the owner's
// accounts reaches a manager without its amounts: no receipt then.
import { phoneWithCountry } from '../../shared/countries.js';
import { esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { t } from '../i18n.js';
import { today, formatNumber, formatDate, formatMoney } from '../format.js';
import { saleAmount, saleCredit, ownersSale, receivables } from '../../shared/money.js';

// A short number for the receipt: the start of the sale's id.
export const receiptNumber = (sale) => sale.id.replace(/-/g, '').slice(0, 8).toUpperCase();

// A phone number as wa.me wants it: digits with the country code (added to a local
// number of a known country, shared/countries.js).
export function waNumber(phone) {
  let n = String(phone || '').replace(/[^\d+]/g, '');
  if (n.startsWith('+')) n = n.slice(1);
  else if (n.startsWith('00')) n = n.slice(2);
  n = n.replace(/\D/g, '');
  n = (phoneWithCountry(n) || n).replace('+', '');
  return n.length >= 8 ? n : '';
}

// Everything the receipt shows, in one place for the page and the WhatsApp text.
function receiptFacts(d, sale) {
  const farm = d.farmMap.get(sale.farm_id);
  const customer = sale.customer_id ? d.byId.customers.get(sale.customer_id) : null;
  const item = d.byId.items.get(sale.item_id);
  const unit = sale.unit_id ? d.byId.units.get(sale.unit_id) : null;
  const account = sale.account_id ? d.byId.money_accounts.get(sale.account_id) : null;
  const amount = saleAmount(sale);
  const credit = customer ? receivables(d, sale.farm_id, today()).find((x) => x.customer.id === customer.id)?.credit || 0 : 0;
  return {
    farm: farm?.name || '',
    place: farm?.location || '',
    number: receiptNumber(sale),
    date: formatDate(sale.date),
    customer: customer?.name || t('receipt.walkIn'),
    phone: customer?.phone || '',
    item: item?.name || '?',
    quantity: `${formatNumber(sale.quantity)}${unit ? ` ${unit.name}` : ''}`,
    unitPrice: formatMoney(sale.unit_price),
    amount: formatMoney(amount),
    paid: formatMoney(sale.paid_now || 0),
    left: saleCredit(sale),
    account: account?.name || '',
    reference: sale.sms_reference || '',
    note: sale.note || '',
    totalCredit: credit,
    seller: d.userMap.get(sale.created_by)?.name || '',
  };
}

// The text sent on WhatsApp (*bold* is WhatsApp's own markup).
export function receiptText(f) {
  const lines = [
    `*${f.farm}*`,
    `${t('receipt.title')} ${t('receipt.no', { n: f.number })}`,
    `${t('receipt.date')} : ${f.date}`,
    `${t('receipt.customer')} : ${f.customer}`,
    '',
    `${f.item} : ${f.quantity} × ${f.unitPrice} = ${f.amount}`,
    '',
    `*${t('receipt.total')} : ${f.amount}*`,
    `${t('receipt.paid')} : ${f.paid}${f.account ? ` (${f.account})` : ''}`,
  ];
  if (f.left) lines.push(`*${t('receipt.left')} : ${formatMoney(f.left)}*`);
  if (f.totalCredit > 0 && f.totalCredit !== f.left) lines.push(`${t('receipt.totalCredit')} : ${formatMoney(f.totalCredit)}`);
  lines.push('', t('receipt.thanks'));
  return lines.join('\n');
}

export function receiptView(d, id, content) {
  setChrome({ title: t('receipt.title'), back: true });
  const sale = d.byId.sales?.get(id);
  if (!sale || sale.deleted || ownersSale(sale)) {
    content.innerHTML = `<div class="empty">${icon('file')}<strong>${esc(t('receipt.none'))}</strong></div>`;
    return;
  }
  const f = receiptFacts(d, sale);
  const wa = waNumber(f.phone);
  const href = `https://wa.me/${wa}?text=${encodeURIComponent(receiptText(f))}`;
  const line = (label, value, strong) => `<div class="receipt-line${strong ? ' strong' : ''}"><span>${esc(label)}</span><span>${esc(value)}</span></div>`;
  content.innerHTML = `<div class="no-print" style="display:grid;gap:10px;margin-bottom:14px">
      <a class="btn primary block" href="${esc(href)}" target="_blank" rel="noopener">${icon('share')}${esc(t(wa ? 'receipt.whatsapp' : 'receipt.whatsappPick'))}</a>
      <button class="btn block" data-print>${icon('file')}${esc(t('receipt.print'))}</button>
      ${f.phone && !wa ? `<p class="hint" style="margin:0 4px">${esc(t('receipt.badPhone'))}</p>` : ''}
    </div>
    <div class="receipt">
      <div class="receipt-head"><b>${esc(f.farm)}</b>${f.place ? `<small>${esc(f.place)}</small>` : ''}</div>
      <div class="receipt-title">${esc(t('receipt.title'))} <span>${esc(t('receipt.no', { n: f.number }))}</span></div>
      ${line(t('receipt.date'), f.date)}
      ${line(t('receipt.customer'), f.customer)}
      ${f.phone ? line(t('receipt.phone'), f.phone) : ''}
      <table class="receipt-items">
        <thead><tr><th>${esc(t('receipt.item'))}</th><th>${esc(t('receipt.qty'))}</th><th>${esc(t('receipt.unitPrice'))}</th><th>${esc(t('receipt.amount'))}</th></tr></thead>
        <tbody><tr><td>${esc(f.item)}</td><td>${esc(f.quantity)}</td><td>${esc(f.unitPrice)}</td><td>${esc(f.amount)}</td></tr></tbody>
      </table>
      ${line(t('receipt.total'), f.amount, true)}
      ${line(t('receipt.paid'), f.paid)}
      ${f.account ? line(t('receipt.paidBy'), f.reference ? `${f.account} · ${f.reference}` : f.account) : ''}
      ${f.left ? line(t('receipt.left'), formatMoney(f.left), true) : line(t('receipt.left'), formatMoney(0))}
      ${f.totalCredit > 0 && f.totalCredit !== f.left ? line(t('receipt.totalCredit'), formatMoney(f.totalCredit)) : ''}
      ${f.note ? `<p class="receipt-note">${esc(f.note)}</p>` : ''}
      <p class="receipt-foot">${esc(t('receipt.thanks'))}${f.seller ? `<br><small>${esc(t('receipt.by', { who: f.seller }))}</small>` : ''}</p>
    </div>`;
  content.onclick = (e) => {
    if (e.target.closest('[data-print]')) window.print();
  };
}
