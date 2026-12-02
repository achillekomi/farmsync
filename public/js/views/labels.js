// QR codes on the collars.
// - #/labels: a sheet of labels to print (number in big, line colour, species, QR code).
// - The QR holds a link "<app>/#/q/<number>", so any QR reader opens the app on it, and
//   the in-app scanner (Android: BarcodeDetector) reads the same link.
// - #/q/<number>: finds the animal or batch with that number on the person's farms.
// Where scanning isn't possible (iPhone), the number printed in big is typed in "Number".
import { esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { openSheet, closeSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { animalStatus, isActiveBatch, lineColour } from '../../shared/livestock.js';
import { rowName } from '../ui/fields.js';
import { qrSvg } from '../qr.js';
import { ui } from './animals.js';

export const labelUi = { species: null, batches: false };

// The link in a collar's QR code.
export const labelLink = (code) => `${location.origin}/#/q/${encodeURIComponent(code)}`;

// Colour names of the catalogue → printed colour (unknown names get a grey outline).
const COLOURS = {
  rouge: '#d32f2f', red: '#d32f2f', bleu: '#1e5bd6', blue: '#1e5bd6', vert: '#2e8b3a', green: '#2e8b3a', jaune: '#f2c200', yellow: '#f2c200',
  blanc: '#ffffff', white: '#ffffff', noir: '#111111', black: '#111111', orange: '#f07c00', violet: '#7b3fb5', purple: '#7b3fb5',
  rose: '#e75b9a', pink: '#e75b9a', marron: '#7a4b2a', brown: '#7a4b2a', gris: '#8a8a8a', grey: '#8a8a8a', gray: '#8a8a8a',
};
export const colourOf = (name) => COLOURS[String(name || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')] || null;

const shownFarms = (d) => (ui.farm && d.farms.some((f) => f.id === ui.farm) ? d.farms.filter((f) => f.id === ui.farm) : d.farms);

export function labelsView(d, content, rerender) {
  setChrome({ title: t('qr.title'), back: true });
  const farmIds = new Set(shownFarms(d).map((f) => f.id));
  const animals = d.rows.animals.filter((a) => farmIds.has(a.farm_id) && animalStatus(d, a) === 'present');
  const batches = d.rows.batches.filter((b) => farmIds.has(b.farm_id) && isActiveBatch(b));
  const speciesIds = [...new Set([...animals, ...(labelUi.batches ? batches : [])].map((r) => r.species_id))];
  if (labelUi.species && !speciesIds.includes(labelUi.species)) labelUi.species = null;
  const species = speciesIds.map((id) => d.byId.species.get(id)).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  const keep = (r) => !labelUi.species || r.species_id === labelUi.species;
  const many = farmIds.size > 1;

  const label = (code, sp, colourName, farm) => {
    const hex = colourOf(colourName);
    return `<div class="qr-label">${qrSvg(labelLink(code), code)}
      <div class="qr-text"><b>${esc(code)}</b><small>${esc(sp?.name || '')}${many ? ` · ${esc(farm?.name || '')}` : ''}</small>
      ${colourName ? `<span class="qr-colour"><i style="background:${hex || 'transparent'}"></i>${esc(colourName)}</span>` : ''}</div></div>`;
  };
  const list = [
    ...animals.filter(keep).sort((a, b) => a.tag.localeCompare(b.tag)).map((a) => {
      const c = lineColour(d, a);
      return label(a.tag, d.byId.species.get(a.species_id), c ? rowName(d, 'collar_colours', d.byId.collar_colours.get(c)) : '', d.farmMap.get(a.farm_id));
    }),
    ...(labelUi.batches ? batches.filter(keep).sort((a, b) => a.code.localeCompare(b.code)).map((b) => label(b.code, d.byId.species.get(b.species_id), '', d.farmMap.get(b.farm_id))) : []),
  ];
  const chip = (key, text, pressed) => `<button class="chip" data-chip="${esc(key)}" aria-pressed="${pressed}">${esc(text)}</button>`;
  content.innerHTML = `<p class="hint no-print" style="margin:4px 4px 10px">${esc(t('qr.labelsHint'))}</p>
    <div class="chips no-print" role="toolbar">${chip('', t('qr.allSpecies'), !labelUi.species)}${species.map((s) => chip(s.id, s.name, labelUi.species === s.id)).join('')}${batches.length ? chip('batches', t('qr.withBatches'), labelUi.batches) : ''}</div>
    ${list.length
      ? `<button class="btn primary block no-print" data-print style="margin-bottom:14px">${icon('file')}${esc(t('qr.print', { n: list.length }))}</button><div class="qr-sheet">${list.join('')}</div>`
      : `<div class="empty">${icon('paw')}<strong>${esc(t('qr.none'))}</strong></div>`}`;
  content.onclick = (e) => {
    if (e.target.closest('[data-print]')) return window.print();
    const c = e.target.closest('[data-chip]');
    if (!c) return;
    if (c.dataset.chip === 'batches') labelUi.batches = !labelUi.batches;
    else labelUi.species = c.dataset.chip || null;
    rerender();
  };
}

// #/q/<number>: open the animal or batch with that number (a scanned collar).
export function openCode(d, code, content) {
  const q = decodeURIComponent(code).trim().toUpperCase().replace(/\s+/g, '');
  const hits = [
    ...d.rows.animals.filter((a) => a.tag.toUpperCase() === q).map((a) => [`#/animal/${a.id}`, `${a.tag} · ${d.farmMap.get(a.farm_id)?.name || ''}`]),
    ...d.rows.batches.filter((b) => b.code.toUpperCase().replace(/\s+/g, '') === q).map((b) => [`#/batch/${b.id}`, `${b.code} · ${d.farmMap.get(b.farm_id)?.name || ''}`]),
  ];
  ui.fromList = false;
  if (hits.length === 1) return location.replace(hits[0][0]);
  setChrome({ title: q, back: true });
  content.innerHTML = `<div class="empty">${icon('search')}<strong>${esc(hits.length ? t('herd.findMany', { n: hits.length }) : t('qr.notFound', { code: q }))}</strong>${hits.length ? '' : esc(t('qr.notFoundHint'))}</div>
    ${hits.length ? `<div class="card rows">${hits.map(([href, text]) => `<a class="row" href="${esc(href)}"><span class="label">${esc(text)}</span>${icon('chev')}</a>`).join('')}</div>` : ''}`;
  content.onclick = null;
}

// The number in a scanned text: our link, or a bare number on an older collar.
export function codeFromScan(text) {
  const m = String(text || '').match(/#\/q\/([^?#\s]+)/);
  if (m) return decodeURIComponent(m[1]);
  const bare = String(text || '').trim();
  return /^[A-Za-z0-9-]{2,40}$/.test(bare) ? bare : null;
}

export const canScan = () => 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

// Scan a collar with the back camera; the sheet closes on the first QR code read.
export async function scanSheet() {
  let stream;
  try {
    const formats = await BarcodeDetector.getSupportedFormats();
    if (!formats.includes('qr_code')) throw new Error('no_qr');
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch {
    return toast(t('qr.noCamera'));
  }
  const detector = new BarcodeDetector({ formats: ['qr_code'] });
  const sh = openSheet(`<h2>${esc(t('qr.scan'))}</h2><p class="hint">${esc(t('qr.scanHint'))}</p>
    <div class="scan-box"><video playsinline muted></video><span class="scan-frame"></span></div>
    <button class="btn quiet block" data-close style="margin-top:12px">${esc(t('common.cancel'))}</button>`);
  const video = sh.querySelector('video');
  video.srcObject = stream;
  video.play().catch(() => {});
  sh.querySelector('[data-close]').onclick = () => closeSheet();
  const stop = () => stream.getTracks().forEach((tr) => tr.stop());
  const tick = async () => {
    if (!sh.isConnected) return stop();
    try {
      if (video.readyState >= 2) {
        for (const code of await detector.detect(video)) {
          const found = codeFromScan(code.rawValue);
          if (found) {
            stop();
            closeSheet(true);
            location.hash = `#/q/${encodeURIComponent(found)}`;
            return;
          }
        }
      }
    } catch {
      /* a frame that can't be read: try the next one */
    }
    setTimeout(tick, 250);
  };
  tick();
}

