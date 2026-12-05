// Choosing an animal (a mother, a father, one of a couple) by its face: each animal
// of the list shows as a card with its latest photo, its number, its collar colour and
// its age, so nobody has to remember numbers. The <select> stays the form's value (and
// the fallback list); tapping a card sets it. Photos come from the phone's cache, or are
// fetched when online once the card shows; otherwise the card says so.
import { esc, icon } from './dom.js';
import { t } from '../i18n.js';
import { formatAge, today } from '../format.js';
import { localUrl, downloadFile } from '../files.js';
import { isOnline } from '../api.js';
import { rowName } from './fields.js';
import { animalStatus, lineColour, ageOn } from '../../shared/livestock.js';

// A dot of the collar colour, when its name says which colour it is.
const DOTS = [
  [/rouge|red|dz[iì]/i, '#c8372d'], [/bleu|blue/i, '#2f6db5'], [/vert|green/i, '#2e8b4e'], [/jaune|yellow/i, '#e8c22a'],
  [/orange/i, '#e9802a'], [/violet|mauve|purple/i, '#7d4fb0'], [/rose|pink/i, '#e27aa8'], [/marron|brun|brown/i, '#7a4b2a'],
  [/noir|black/i, '#1d1d1d'], [/blanc|white/i, '#f4f4f4'], [/gris|grey|gray/i, '#8a8f8c'],
];
// "— Unknown —" as a card's word: "Unknown".
const bare = (text) => text.replace(/^[—-]\s*|\s*[—-]$/g, '').trim();
const dotColour = (name) => DOTS.find(([re]) => re.test(name || ''))?.[1] || null;

// The photo of an animal: its latest picture.
export const animalPhoto = (d, id) =>
  d.attachments
    .filter((a) => a.parent_table === 'animals' && a.parent_id === id && a.mime.startsWith('image/'))
    .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))[0] || null;

function card(d, a, selected, day) {
  const c = lineColour(d, a);
  const colour = c ? rowName(d, 'collar_colours', d.byId.collar_colours.get(c)) : '';
  const dot = dotColour(colour);
  const age = formatAge(ageOn('animals', a, day));
  const status = animalStatus(d, a);
  const photo = animalPhoto(d, a.id);
  return `<button type="button" class="pick${selected ? ' on' : ''}${status !== 'present' ? ' out' : ''}" data-pick="${esc(a.id)}" aria-pressed="${selected}">
    <span class="pick-photo"${photo ? ` data-photo="${esc(photo.id)}"` : ''}>${icon(photo ? 'camera' : 'paw')}<small>${esc(photo ? '' : t('pick.noPhoto'))}</small></span>
    <b>${esc(a.tag)}</b>
    ${colour ? `<span class="pick-line">${dot ? `<i class="dot" style="background:${dot}"></i>` : ''}${esc(colour)}</span>` : ''}
    ${age || status !== 'present' ? `<span class="pick-line">${esc([age, status !== 'present' ? t(`enum.${status}`) : ''].filter(Boolean).join(' · '))}</span>` : ''}
  </button>`;
}

// Turns `select` (options = animal ids) into cards shown under it. `species()` may name
// the species to keep (the others are hidden, unless chosen); `none` is the text of the
// empty choice (no card when the select has no empty option).
export function animalPicker(d, select, { species, none } = {}) {
  if (!select) return null;
  const day = today();
  const all = [...select.options].map((o) => [o.value, o.textContent]);
  const blank = all.find(([v]) => v === '');
  const ids = all.map(([v]) => v).filter(Boolean);
  const box = document.createElement('div');
  box.className = 'picks';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', select.closest('.field')?.querySelector('span')?.textContent || '');
  (select.closest('.field') || select).after(box);
  let seen = null;

  const visible = () => {
    const sp = species?.() || null;
    return ids
      .map((id) => d.byId.animals.get(id))
      .filter((a) => a && (!sp || a.species_id === sp || a.id === select.value))
      .sort((a, b) => (animalStatus(d, a) === 'present' ? 0 : 1) - (animalStatus(d, b) === 'present' ? 0 : 1) || a.tag.localeCompare(b.tag));
  };
  const render = () => {
    const list = visible();
    // The list follows the cards (the same choices, for those who prefer it).
    const cur = select.value;
    const keep = new Set(list.map((a) => a.id));
    if (cur && !keep.has(cur)) select.value = '';
    select.innerHTML = `${blank ? `<option value="">${esc(blank[1])}</option>` : ''}${all
      .filter(([v]) => v && keep.has(v))
      .map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`)
      .join('')}`;
    select.value = keep.has(cur) ? cur : '';
    box.innerHTML = list.length
      ? `${blank ? `<button type="button" class="pick none${select.value ? '' : ' on'}" data-pick="" aria-pressed="${!select.value}"><span class="pick-photo">${icon('x')}</span><b>${esc(none || bare(blank[1]) || bare(t('common.none')))}</b></button>` : ''}${list
          .map((a) => card(d, a, a.id === select.value, day))
          .join('')}`
      : `<p class="hint">${esc(t('pick.empty'))}</p>`;
    seen?.disconnect();
    seen = 'IntersectionObserver' in window ? new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && (seen.unobserve(e.target), loadPhoto(d, e.target))), { root: box, rootMargin: '0px 200px' }) : null;
    box.querySelectorAll('[data-photo]').forEach((el) => (seen ? seen.observe(el) : loadPhoto(d, el)));
    box.querySelector('.pick.on')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  };
  box.onclick = (e) => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    select.value = b.dataset.pick;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  };
  // The list may be changed by hand too: the cards follow.
  select.addEventListener('change', () =>
    box.querySelectorAll('[data-pick]').forEach((b) => {
      const on = b.dataset.pick === select.value;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on);
    })
  );
  render();
  return { refresh: render };
}

async function loadPhoto(d, el) {
  const att = d.attachments.find((a) => a.id === el.dataset.photo);
  if (!att) return;
  let url = await localUrl(att.id);
  if (!url && att.uploaded && isOnline()) url = await downloadFile(att).catch(() => null);
  if (!el.isConnected) return;
  if (url) {
    const img = new Image();
    img.alt = '';
    img.src = url;
    el.prepend(img);
    el.querySelector('small').textContent = '';
  } else el.querySelector('small').textContent = t(att.uploaded ? 'pick.photoOnline' : 'pick.photoOtherPhone');
}
