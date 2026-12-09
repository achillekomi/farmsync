// « Où trouver… ? »: the magnifying glass of the header. A word typed (« site »,
// « vaccin », « dette ») lists the actions with their path, and a tap opens the right
// screen, the remaining buttons shown in a message. Works offline; each person only
// sees what their role on a farm lets them do (the server still checks every change).
import { $, esc, icon } from '../ui/dom.js';
import { openSheet, closeSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { moneyTab } from '../ui/shell.js';
import { t, DICTS, getLang } from '../i18n.js';
import { can } from '../../shared/tables.js';
import { roleOn, isAdmin } from '../auth.js';
import { ENTRIES } from '../find-index.js';
import { words, queryWords, score } from '../find-match.js';

const OPS = { '+': 'create', '~': 'update', '-': 'delete', '': 'read' };

// Does every condition hold on this farm? (farm is null for conditions about the person.)
function holds(farm, need, { roleOf, admin }) {
  const role = farm ? roleOf(farm.id) : null;
  return need
    .split(' ')
    .filter(Boolean)
    .every((c) => {
      if (c === '@admin') return admin;
      if (!farm) return false;
      if (c === '@owner') return can('owner_expenses', role, 'read');
      if (c === '@manage') return role === 'admin' || role === 'owner';
      if (c === '@crops') return farm.module_crops !== 0;
      if (c === '@layers') return !!farm.module_layers;
      if (c === '@livestock') return farm.module_livestock !== 0;
      const m = c.match(/^(\w+)([+~-]?)$/);
      return !!m && can(m[1], role, OPS[m[2]]);
    });
}

const label = (key) => (key === '@money' ? t(moneyTab()) : t(key));
const split = (path) => path.split('|').map((part) => part.split('>').map((s) => s.trim()).filter(Boolean));

// The actions this person can use, one per farm when the screen belongs to a farm.
export function findEntries(d, who = { roleOf: roleOn, admin: isAdmin() }) {
  const out = [];
  for (const [id, hash, path, need] of ENTRIES) {
    const perFarm = need.split(' ').some((c) => c && c !== '@admin');
    if (!perFarm) {
      if (holds(null, need, who)) out.push({ id, hash, path });
      continue;
    }
    const farms = d.farms.filter((f) => holds(f, need, who));
    if (!farms.length) continue;
    if (hash.includes('{farm}')) for (const f of farms) out.push({ id, hash: hash.replace('{farm}', f.id), path, farm: farms.length > 1 ? f.name : null });
    else out.push({ id, hash, path });
  }
  return out.map((e, order) => {
    const [screens, steps = []] = split(e.path);
    const both = (key) => [DICTS[getLang()]?.[key], DICTS.fr[key], DICTS.en[key]].filter(Boolean).join(' ');
    const crumbs = [...screens, ...steps];
    return {
      ...e,
      order,
      title: t(`find.e.${e.id}`),
      crumbs: crumbs.map(label),
      steps: steps.map(label),
      group: label(screens[0] || steps[0]),
      // What a search looks at: the title most, then the extra words, then the path.
      fields: [
        [words(both(`find.e.${e.id}`)), 3],
        [words(both(`find.w.${e.id}`)), 2],
        [words(`${crumbs.map((k) => (k === '@money' ? `${both('nav.money')} ${both('nav.cash')}` : both(k))).join(' ')} ${e.farm || ''}`), 1],
      ],
    };
  });
}

export function searchEntries(entries, q) {
  const qw = queryWords(q);
  const scored = entries.map((e) => [score(qw, e.fields), e]);
  // Far behind the best answers: a word that only looks alike, left out.
  const best = Math.max(0, ...scored.map(([s]) => s));
  return scored
    .filter(([s]) => s > 0 && s >= best * 0.4)
    .sort((a, b) => b[0] - a[0] || a[1].order - b[1].order)
    .slice(0, 15)
    .map(([, e]) => e);
}

const rowHtml = (e) => `<button class="row" data-go="${e.order}"><span class="label">${esc(e.title)}${e.farm ? ` · ${esc(e.farm)}` : ''}<small class="find-path">${esc(e.crumbs.join(' › '))}</small></span>${icon('chev')}</button>`;

function allHtml(entries) {
  const groups = new Map();
  for (const e of entries) groups.set(e.group, [...(groups.get(e.group) || []), e]);
  return `<div class="group-title">${esc(t('find.all'))}</div>${[...groups]
    .map(([g, list]) => `<div class="group-title find-group">${esc(g)}</div><div class="card rows">${list.map(rowHtml).join('')}</div>`)
    .join('')}`;
}

function go(e) {
  closeSheet();
  if (e.hash && location.hash !== e.hash) location.hash = e.hash;
  if (e.steps.length) setTimeout(() => toast(t('find.then', { steps: e.steps.join(' › ') }), null, { ms: 8000 }), 300);
}

export function openFindSheet(d) {
  const entries = findEntries(d);
  const sh = openSheet(
    `<h3>${esc(t('find.title'))}</h3>
    <label class="field"><span>${esc(t('find.label'))}</span><input class="input" type="search" name="q" autocomplete="off" enterkeyhint="search" placeholder="${esc(t('find.placeholder'))}"></label>
    <p class="hint" style="margin:-4px 4px 12px">${esc(t('find.hint'))}</p>
    <div data-results></div>`
  );
  sh.classList.add('tall');
  const input = $('input', sh);
  const out = $('[data-results]', sh);
  let shown = [];
  const show = () => {
    const q = input.value.trim();
    shown = q ? searchEntries(entries, q) : [];
    out.innerHTML = !q
      ? allHtml(entries)
      : shown.length
        ? `<div class="card rows">${shown.map(rowHtml).join('')}</div>`
        : `<p class="hint" style="margin:0 4px 12px">${esc(t('find.none'))}</p>${allHtml(entries)}`;
  };
  input.oninput = show;
  input.onkeydown = (ev) => {
    if (ev.key === 'Enter' && shown[0]) go(shown[0]);
  };
  out.onclick = (ev) => {
    const b = ev.target.closest('[data-go]');
    if (b) go(entries[Number(b.dataset.go)]);
  };
  show();
}
