// Legal notice, privacy and terms of use: three pages in a sheet, opened from the
// sign-in screen (links at the bottom) and from Compte > À propos. The texts ship with
// the app (i18n-legal.js), so they open offline and before signing in. Who publishes
// the app comes from the server (GET /api/legal, set by an admin), kept on the phone,
// and from shared/legal.js on a phone that never reached the server.
import { $, $$, esc, icon } from '../ui/dom.js';
import { openSheet, formSheet, closeSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { formatDate } from '../format.js';
import { getMeta, setMeta } from '../db.js';
import { apiGet, apiPut, isOnline } from '../api.js';
import { isAdmin } from '../auth.js';
import { LEGAL_FIELDS, LEGAL_TEXTS_DATE, legalFacts } from '../../shared/legal.js';

const PAGES = {
  notice: { title: 'legal.notice', hint: 'legal.noticeHint', sections: ['host', 'ip', 'contact'] },
  privacy: { title: 'legal.privacy', hint: 'legal.privacyHint', sections: ['who', 'what', 'why', 'see', 'where', 'keep', 'safe', 'rights'] },
  terms: { title: 'legal.terms', hint: 'legal.termsHint', sections: ['what', 'accounts', 'data', 'owner', 'use', 'limits', 'end'] },
};
// The publisher's facts shown at the top of the legal notice, in this order. One not given
// yet is left out, except for admins, who see it "à compléter".
// Fields of the admin's form that come with an example.
const HINTS = ['publisher_address', 'capital'];
const NOTICE_FACTS = ['publisher_name', 'publisher_address', 'rccm', 'nif', 'capital', 'director'];

const localFacts = async () => legalFacts(await getMeta('legal').catch(() => null));

// Asks the server for the latest facts; keeps them for offline. Null when unreachable.
async function fetchFacts() {
  try {
    const f = legalFacts(await apiGet('/api/legal', { timeout: 8000 }));
    await setMeta('legal', f).catch(() => {});
    return f;
  } catch {
    return null;
  }
}

// "info@… · +228 …", or "à compléter".
function contactText(f) {
  const c = [f.contact_email, f.contact_phone].filter(Boolean).join(' · ');
  return c || t('legal.missing');
}

// A body: paragraphs separated by a blank line, "- " lines as a list. Escaped first;
// {publisher} and {contact} are filled after, escaped too.
function bodyHtml(text, f) {
  const fill = (s) =>
    esc(s)
      .replaceAll('{publisher}', `<strong>${esc(f.publisher_name || t('legal.missing'))}</strong>`)
      .replaceAll('{contact}', esc(contactText(f)));
  return text
    .split('\n\n')
    .map((para) => {
      let html = '';
      let list = [];
      const flush = () => {
        if (list.length) html += `<ul>${list.map((l) => `<li>${fill(l)}</li>`).join('')}</ul>`;
        list = [];
      };
      for (const line of para.split('\n')) {
        if (line.startsWith('- ')) list.push(line.slice(2));
        else (flush(), (html += `<p>${fill(line)}</p>`));
      }
      flush();
      return html;
    })
    .join('');
}

function pageHtml(page, f) {
  const p = PAGES[page];
  const facts =
    page === 'notice'
      ? `<div class="card rows legal-facts">${NOTICE_FACTS.filter((k) => f[k] || isAdmin()).map(
          (k) => `<div class="row"><span class="label">${esc(t(`legal.f.${k}`))}</span><span class="value ${f[k] ? '' : 'late'}">${esc(f[k] || t('legal.missing'))}</span></div>`
        ).join('')}</div>`
      : '';
  return `<div class="legal" data-legal="${page}">
    <h3>${esc(t(p.title))}</h3>
    <p class="hint legal-date">${esc(t('legal.updated', { date: formatDate(LEGAL_TEXTS_DATE) }))}</p>
    ${isAdmin() ? `<p class="callout">${esc(t('legal.notAdvice'))}</p>` : ''}
    ${facts}
    ${p.sections.map((s) => `<h4>${esc(t(`legal.${page}.${s}.title`))}</h4>${bodyHtml(t(`legal.${page}.${s}.body`), f)}`).join('')}
    <div class="legal-other">${Object.keys(PAGES)
      .filter((k) => k !== page)
      .map((k) => `<button class="btn quiet" type="button" data-legal-open="${k}">${esc(t(PAGES[k].title))}</button>`)
      .join('')}</div>
    <button class="btn primary block" type="button" data-legal-close>${esc(t('common.close'))}</button>
  </div>`;
}

export async function openLegal(page) {
  const f = await localFacts();
  const mount = (sh) => {
    $('[data-legal-close]', sh).onclick = () => closeSheet();
    $$('[data-legal-open]', sh).forEach((b) => (b.onclick = () => openLegal(b.dataset.legalOpen)));
  };
  const sh = openSheet(pageHtml(page, f), mount);
  sh.classList.add('tall');
  // Newer facts from the server: redraw the page if it is still open.
  const fresh = await fetchFacts();
  if (fresh && sh.isConnected && JSON.stringify(fresh) !== JSON.stringify(f)) {
    const top = sh.scrollTop;
    $('.legal', sh).outerHTML = pageHtml(page, fresh);
    mount(sh);
    sh.scrollTop = top;
  }
}

// "Contacter le service client": WhatsApp, call, e-mail, with the publisher's contact.
export async function openSupport() {
  const draw = (f) => {
    const digits = f.contact_phone.replace(/\D/g, '');
    const ways = [
      digits && [`https://wa.me/${digits}?text=${encodeURIComponent(t('support.waText'))}`, 'chat', t('support.whatsapp'), f.contact_phone],
      digits && [`tel:+${digits}`, 'user', t('support.call'), f.contact_phone],
      f.contact_email && [`mailto:${f.contact_email}?subject=${encodeURIComponent(t('support.mailSubject'))}`, 'send', t('support.mail'), f.contact_email],
    ].filter(Boolean);
    return `<div class="support"><h3>${esc(t('support.title'))}</h3>
      <p class="hint" style="margin-top:-8px">${esc(t('support.lead', { publisher: f.publisher_name || t('legal.missing') }))}</p>
      ${
        ways.length
          ? `<div class="card rows">${ways
              .map(([href, ic, label, value]) => `<a class="row" href="${esc(href)}" target="_blank" rel="noopener">${icon(ic)}<span class="label">${esc(label)}<small>${esc(value)}</small></span>${icon('chev')}</a>`)
              .join('')}</div>`
          : `<p class="callout">${esc(t('support.none'))}</p>`
      }
      <p class="hint" style="margin:12px 4px">${esc(t('support.farmFirst'))}</p>
      <button class="btn primary block" type="button" data-support-close>${esc(t('common.close'))}</button></div>`;
  };
  const f = await localFacts();
  const mount = (sh) => ($('[data-support-close]', sh).onclick = () => closeSheet());
  const sh = openSheet(draw(f), mount);
  const fresh = await fetchFacts();
  if (fresh && sh.isConnected && JSON.stringify(fresh) !== JSON.stringify(f)) {
    $('.support', sh).outerHTML = draw(fresh);
    mount(sh);
  }
}

// The links at the bottom of the sign-in screen.
export function legalLinksHtml() {
  return `<nav class="legal-links" aria-label="${esc(t('legal.about'))}">
    <button type="button" class="legal-help" data-support>${esc(t('support.needHelp'))}</button>
    <button type="button" data-legal-open="notice">${esc(t('legal.notice'))}</button><span aria-hidden="true">·</span>
    <button type="button" data-legal-open="privacy">${esc(t('legal.privacy'))}</button><span aria-hidden="true">·</span>
    <button type="button" data-legal-open="terms">${esc(t('legal.termsShort'))}</button></nav>`;
}

// The "À propos" section of Compte; admins also set who publishes the app.
export function legalSectionHtml() {
  return `<div class="group-title">${esc(t('legal.about'))}</div>
    <div class="card rows">
      <button class="row" data-support>${icon('chat')}<span class="label">${esc(t('support.title'))}<small>${esc(t('support.hint'))}</small></span>${icon('chev')}</button>
      ${Object.entries(PAGES)
        .map(([k, p]) => `<button class="row" data-legal-open="${k}">${icon('file')}<span class="label">${esc(t(p.title))}<small>${esc(t(p.hint))}</small></span>${icon('chev')}</button>`)
        .join('')}
      ${isAdmin() ? `<button class="row" data-legal-edit>${icon('edit')}<span class="label">${esc(t('legal.edit'))}<small>${esc(t('legal.editHint'))}</small></span>${icon('chev')}</button>` : ''}
    </div>`;
}

export function wireLegal(root) {
  $$('[data-legal-open]', root).forEach((b) => (b.onclick = () => openLegal(b.dataset.legalOpen)));
  $$('[data-support]', root).forEach((b) => (b.onclick = openSupport));
  const edit = $('[data-legal-edit]', root);
  if (edit) edit.onclick = publisherSheet;
}

// Admins only (the server refuses anyone else). Online: the facts are the same for every farm.
async function publisherSheet() {
  if (!isOnline()) return toast(t('err.offline'));
  const f = (await fetchFacts()) || (await localFacts());
  const field = (k) =>
    `<label class="field"><span>${esc(t(`legal.f.${k}`))}${k === 'publisher_name' ? '' : ` <em class="optional">${esc(t('common.optional'))}</em>`}</span>
      <input class="input" name="${k}" value="${esc(f[k])}" maxlength="${LEGAL_FIELDS[k]}" ${k === 'contact_email' ? 'type="email" inputmode="email"' : k === 'contact_phone' ? 'type="tel" inputmode="tel"' : ''}>
      ${HINTS.includes(k) ? `<small class="hint">${esc(t(`legal.hint.${k}`))}</small>` : ''}</label>`;
  formSheet(t('legal.edit'), `<p class="hint" style="margin-top:-8px">${esc(t('legal.editHint'))}</p>${Object.keys(LEGAL_FIELDS).map(field).join('')}`, t('common.save'), async (v) => {
    const saved = legalFacts(await apiPut('/api/legal', v));
    await setMeta('legal', saved).catch(() => {});
    closeSheet();
    toast(t('legal.saved'));
  });
}
