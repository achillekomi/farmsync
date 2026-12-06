// The "Animals" tab: groups (poultry, pigs…) → species → batches and animals, with
// their headcount, age, stage and what needs attention. New batches and animals.
import { esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { pickSheet, formSheet, closeSheet } from '../ui/sheet.js';
import { t } from '../i18n.js';
import { today, formatAge, formatNumber } from '../format.js';
import { isAdmin, roleOn } from '../auth.js';
import { can, ENUMS, isHousing } from '../../shared/tables.js';
import { siteOf } from '../../shared/sites.js';
import {
  headcount, animalStatus, stageAt, careDue, birthsToRegister, isActiveBatch, nextTag, lineColour, deathsSince, outsideFathers, housingOf,
} from '../../shared/livestock.js';
import { animalPicker } from '../ui/animal-pick.js';
import { newRecord } from '../ui/record.js';
import { rowName } from '../ui/fields.js';
import { hasOpenReport } from './reports.js';
import { matingSheet } from './breeding.js';
import { broodFarms } from './broods.js';
import { vetFarms } from './vet.js';
import { canScan, scanSheet } from './labels.js';

const isMain = (site) => (site.id.startsWith('site-main-') ? 1 : 0);

export const ui = { all: false, farm: null, site: null, fromList: false };

const PURCHASE_COLS = ['purchase_date', 'purchase_cost', 'account_id'];
// The manager's cash proposed as the account that paid.
const cashFirst = (d, farmId) => d.rows.money_accounts.find((a) => a.farm_id === farmId && a.kind === 'cash')?.id || null;

const farmsWhere = (d, table, op = 'create') => d.farms.filter((f) => can(table, roleOn(f.id), op));
const shownFarms = (d) => (ui.farm && d.farms.some((f) => f.id === ui.farm) ? d.farms.filter((f) => f.id === ui.farm) : d.farms);

// What needs attention on a batch or an animal, for the list and the detail.
export function attention(d, target, row, day = today()) {
  const out = [];
  const care = careDue(d, target, row, day);
  const late = care.filter((c) => c.state === 'overdue').length;
  if (late) out.push({ level: 'bad', text: t('herd.careLate', { n: late }) });
  else if (care.length) out.push({ level: 'warn', text: t('herd.careSoon', { n: care.length }) });
  if (target === 'animals') {
    const births = birthsToRegister(d, row, day);
    if (births) out.push({ level: births.late ? 'bad' : 'warn', text: t('herd.youngToRegister', { n: births.missing }) });
  }
  const dead = deathsSince(d, target, row, day);
  if (dead && target === 'batches') out.push({ level: 'warn', text: t('herd.deaths7', { n: dead }) });
  if (hasOpenReport(d, row.id)) out.push({ level: 'warn', text: t('reports.flag') });
  return out;
}

export function animalsView(d, content, rerender) {
  const farms = shownFarms(d);
  const canBatch = farmsWhere(d, 'batches').length > 0;
  const canAnimal = farmsWhere(d, 'animals').length > 0;
  setChrome({
    title: d.farms.length === 1 ? d.farms[0].name : t('nav.animals'),
    tab: 'animals',
    fab: canBatch || canAnimal ? { label: t('herd.add'), onClick: () => addChooser(d) } : null,
  });
  if (!d.farms.length) {
    content.innerHTML = `<div class="empty">${icon('farm')}<strong>${esc(isAdmin() ? t('herd.emptyAdminTitle') : t('herd.waitingFarmTitle'))}</strong>${esc(
      isAdmin() ? t('herd.emptyAdminText') : t('herd.waitingFarmText')
    )}</div>`;
    return;
  }
  const day = today();
  const farmIds = new Set(farms.map((f) => f.id));
  // Sites of the farms shown: a chip each when there are several, to see one site only.
  // The main site first (the one every farm got), then the others by name.
  const sites = d.rows.sites.filter((x) => farmIds.has(x.farm_id)).sort((a, b) => isMain(b) - isMain(a) || a.name.localeCompare(b.name));
  if (ui.site && !sites.some((x) => x.id === ui.site)) ui.site = null;
  const onSite = (target, r) => !ui.site || siteOf(d, target, r) === ui.site;
  const batches = d.rows.batches.filter((b) => farmIds.has(b.farm_id) && (ui.all || isActiveBatch(b)) && onSite('batches', b));
  const animals = d.rows.animals.filter((a) => farmIds.has(a.farm_id) && (ui.all || animalStatus(d, a) === 'present') && onSite('animals', a));

  const chip = (key, label, pressed) => `<button class="chip" data-chip="${esc(key)}" aria-pressed="${pressed}">${esc(label)}</button>`;
  const chips = `<div class="chips" role="toolbar" aria-label="${esc(t('herd.filter'))}">
    ${canScan() ? `<button class="chip" data-scan aria-label="${esc(t('qr.scan'))}">${icon('camera')}${esc(t('qr.scanShort'))}</button>` : ''}
    <button class="chip" data-find aria-label="${esc(t('herd.find'))}">${icon('search')}${esc(t('herd.findShort'))}</button>
    ${chip('present', t('herd.present'), !ui.all)}${chip('all', t('herd.all'), ui.all)}
    ${d.farms.length > 1 ? d.farms.map((f) => chip(`farm:${f.id}`, f.name, ui.farm === f.id)).join('') : ''}
    ${sites.length > 1 ? chip('site:', t('sites.all'), !ui.site) + sites.map((x) => chip(`site:${x.id}`, x.name, ui.site === x.id)).join('') : ''}</div>`;

  // Sites and housings: heads, places and figures of each.
  const housings = d.rows.plots.some((p) => farmIds.has(p.farm_id) && isHousing(p))
    ? `<a class="card row" href="#/sites" style="margin-bottom:12px">${icon('farm')}<span class="label"><b style="font-weight:650">${esc(t('sites.title'))}</b><small>${esc(t('sites.hint'))}</small></span>${icon('chev')}</a>`
    : '';

  // Breeding, for farms with animals followed one by one.
  const breeding = d.rows.animals.some((a) => farmIds.has(a.farm_id)) && farms.some((f) => can('matings', roleOn(f.id), 'read'))
    ? `<a class="card row" href="#/breeding" style="margin-bottom:12px">${icon('heart')}<span class="label"><b style="font-weight:650">${esc(t('breeding.title'))}</b><small>${esc(t('breeding.hint'))}</small></span>${icon('chev')}</a>`
    : '';

  // Broods (eggs set to hatch), for farms with poultry.
  const broods = broodFarms(d).some((f) => farmIds.has(f.id))
    ? `<a class="card row" href="#/broods" style="margin-bottom:12px">${icon('basket')}<span class="label"><b style="font-weight:650">${esc(t('brood.title'))}</b><small>${esc(t('brood.hint'))}</small></span>${icon('chev')}</a>`
    : '';

  const item = (target, row) => {
    const sp = d.byId.species.get(row.species_id);
    const many = d.farms.length > 1 && !ui.farm;
    const att = attention(d, target, row, day);
    const meta = [];
    if (target === 'batches') {
      const st = stageAt(d, 'batches', row, day);
      meta.push(`<span><b>${esc(t('herd.heads', { n: formatNumber(headcount(d, row)) }))}</b></span>`);
      if (st.age !== null) meta.push(`<span>${esc(formatAge(st.age))}${st.stage ? `, ${esc(st.stage.stage)}` : ''}</span>`);
      if (row.status !== 'active') meta.push(`<span>${esc(t(`enum.${row.status}`))}</span>`);
    } else {
      const status = animalStatus(d, row);
      meta.push(`<span>${esc(t(`enum.${row.sex}`))}</span>`);
      const st = stageAt(d, 'animals', row, day);
      if (st.age !== null) meta.push(`<span>${esc(formatAge(st.age))}${st.stage ? `, ${esc(st.stage.stage)}` : ''}</span>`);
      const colour = lineColour(d, row);
      if (colour) meta.push(`<span>${esc(t('herd.line', { colour: rowName(d, 'collar_colours', d.byId.collar_colours.get(colour)) }))}</span>`);
      if (status !== 'present') meta.push(`<span class="late">${esc(t(`enum.${status}`))}</span>`);
    }
    const housing = d.byId.plots.get(housingOf(d, target, row));
    if (housing) meta.push(`<span>${esc(housing.name)}</span>`);
    if (many) meta.push(`<span>${icon('farm')}${esc(d.farmMap.get(row.farm_id)?.name || '')}</span>`);
    for (const a of att) meta.push(`<span class="${a.level === 'bad' ? 'late' : 'warn'}">${icon('alert')}${esc(a.text)}</span>`);
    const title = target === 'batches' ? row.code : row.tag;
    return `<a class="card item" href="#/${target === 'batches' ? 'batch' : 'animal'}/${esc(row.id)}" data-open>
      <div class="item-body"><div class="item-title">${esc(title)}${target === 'batches' ? '' : ` <small class="sub">${esc(sp?.name || '')}</small>`}</div><div class="meta">${meta.join('')}</div></div>
      ${d.pending.has(row.id) ? `<span class="unsent" title="${esc(t('common.notSent'))}"></span>` : ''}${icon('chev')}</a>`;
  };

  const all = [...batches.map((b) => ['batches', b]), ...animals.map((a) => ['animals', a])];
  const sortKey = ([target, r]) => (target === 'batches' ? `0${r.arrival_date}` : `1${r.tag}`);
  // Species of a list, by group then name, each with its batches then animals.
  const bySpecies = (list) => {
    const species = new Map();
    for (const r of list) {
      const sp = d.byId.species.get(r[1].species_id);
      const key = sp?.id || '?';
      if (!species.has(key)) species.set(key, { sp, list: [] });
      species.get(key).list.push(r);
    }
    const order = (x) => ENUMS.species_group.indexOf(x.sp?.group_name || 'other');
    return [...species.values()].sort((a, b) => order(a) - order(b) || (a.sp?.name || '').localeCompare(b.sp?.name || ''));
  };
  const speciesHtml = ({ sp, list: rows }) => `<div class="group-title">${esc(sp?.name || '?')} · ${esc(t('herd.count', { n: rows.length }))}</div>
    <div class="list">${rows.sort((a, b) => sortKey(a).localeCompare(sortKey(b))).map(([target, r]) => item(target, r)).join('')}</div>`;
  const heads = (list) => list.reduce((n, [target, r]) => n + (target === 'batches' ? Math.max(0, headcount(d, r)) : 1), 0);
  let body;
  if (!all.length) body = `<div class="empty">${icon('paw')}<strong>${esc(ui.all ? t('herd.noneAllTitle') : t('herd.noneTitle'))}</strong>${esc(canBatch || canAnimal ? t('herd.noneText') : '')}</div>`;
  else if (sites.length > 1) {
    // Several sites: site by site (the main one first), then species; those in no
    // housing last.
    const ofSite = new Map(sites.map((x) => [x.id, []]));
    const loose = [];
    for (const r of all) (ofSite.get(siteOf(d, r[0], r[1])) || loose).push(r);
    const block = (title, list) => `<h2 class="section">${esc(title)} <small class="sub">${esc(t('sites.heads', { n: formatNumber(heads(list)) }))}</small></h2>${bySpecies(list).map(speciesHtml).join('')}`;
    body = [...sites.filter((x) => ofSite.get(x.id).length).map((x) => block(x.name, ofSite.get(x.id))), loose.length ? block(t('sites.loose'), loose) : ''].join('');
  } else {
    // One site: group (poultry, pigs…) → species.
    const species = bySpecies(all);
    body = ENUMS.species_group
      .map((g) => [g, species.filter((x) => (x.sp?.group_name || 'other') === g)])
      .filter(([, list]) => list.length)
      .map(([g, list]) => `<h2 class="section">${esc(t(`enum.${g}`))}</h2>${list.map(speciesHtml).join('')}`)
      .join('');
  }
  // Labels with QR codes to print for the collars.
  const labels = animals.length || batches.length
    ? `<a class="card row" href="#/labels" data-labels style="margin-bottom:12px">${icon('tag')}<span class="label"><b style="font-weight:650">${esc(t('qr.labels'))}</b><small>${esc(t('qr.labelsShort'))}</small></span>${icon('chev')}</a>`
    : '';
  // The vet's visits.
  const vet = vetFarms(d).some((f) => farmIds.has(f.id)) && (batches.length || animals.length || d.rows.vet_visits.some((v) => farmIds.has(v.farm_id)))
    ? `<a class="card row" href="#/vet" style="margin-bottom:12px">${icon('paw')}<span class="label"><b style="font-weight:650">${esc(t('vet.title'))}</b><small>${esc(t('vet.hint'))}</small></span>${icon('chev')}</a>`
    : '';
  content.innerHTML = chips + housings + breeding + broods + vet + labels + body;
  content.onclick = (e) => {
    if (e.target.closest('[data-find]')) return findSheet(d);
    if (e.target.closest('[data-scan]')) return scanSheet();
    const chipEl = e.target.closest('[data-chip]');
    if (chipEl) {
      const k = chipEl.dataset.chip;
      if (k === 'present') ui.all = false;
      else if (k === 'all') ui.all = true;
      else if (k.startsWith('site:')) {
        const id = k.slice(5);
        ui.site = !id || ui.site === id ? null : id;
      } else {
        const id = k.slice(5);
        ui.farm = ui.farm === id ? null : id;
      }
      return rerender();
    }
    if (e.target.closest('[data-open]')) ui.fromList = true;
  };
}

// Find a batch or an animal by its number (the number on the collar), even offline.
function findSheet(d) {
  formSheet(
    t('herd.find'),
    `<label class="field"><span>${esc(t('herd.findLabel'))}</span><input class="input" name="q" autocapitalize="characters" autocomplete="off" placeholder="P26-07"></label>`,
    t('herd.findGo'),
    (f) => {
      const q = (f.q || '').trim().toUpperCase().replace(/\s+/g, '');
      if (!q) return;
      const hits = [
        ...d.rows.animals.filter((a) => a.tag.toUpperCase().includes(q)).map((a) => [`#/animal/${a.id}`, `${a.tag}, ${d.byId.species.get(a.species_id)?.name || ''}`]),
        ...d.rows.batches.filter((b) => b.code.toUpperCase().replace(/\s+/g, '').includes(q)).map((b) => [`#/batch/${b.id}`, t('herd.batchTitle', { code: b.code })]),
      ];
      if (!hits.length) throw Object.assign(new Error('none'), { code: 'not_found_tag' });
      const go = (hash) => {
        closeSheet(true);
        ui.fromList = false;
        location.hash = hash;
      };
      if (hits.length === 1) return go(hits[0][0]);
      pickSheet(t('herd.findMany', { n: hits.length }), hits.slice(0, 30), null, go);
    }
  );
}

function addChooser(d) {
  const options = [];
  if (farmsWhere(d, 'batches').length) options.push(['batch', t('herd.newBatch')]);
  if (farmsWhere(d, 'animals').length) options.push(['animal', t('herd.newAnimal')]);
  if (farmsWhere(d, 'matings').length && d.rows.animals.length) options.push(['mating', t('breeding.new')]);
  pickSheet(t('herd.add'), options, null, (v) => {
    const open = (farmId) => (v === 'batch' ? batchSheet(d, farmId) : v === 'animal' ? animalSheet(d, farmId) : matingSheet(d, farmId));
    const list = farmsWhere(d, v === 'batch' ? 'batches' : v === 'animal' ? 'animals' : 'matings');
    const chosen = list.find((f) => f.id === ui.farm) || (list.length === 1 && list[0]);
    if (chosen) return open(chosen.id);
    // Several farms and none chosen in the list: ask which one first.
    pickSheet(t('herd.whichFarm'), list.map((f) => [f.id, f.name]), null, open);
  });
}

const go = (hash) => () => {
  ui.fromList = false;
  location.hash = hash;
};

// A new batch: species (raised in batches), code, arrival, age then, heads, cost.
export function batchSheet(d, farmId) {
  const year = today().slice(0, 4);
  const n = d.rows.batches.filter((b) => b.farm_id === farmId && b.arrival_date?.startsWith(year)).length + 1;
  newRecord(d, {
    table: 'batches',
    farmId,
    title: t('herd.newBatch'),
    intro: `<p class="hint" style="margin-top:-8px">${esc(t('herd.newBatchExplain'))}</p>`,
    fields: [
      ['species_id', { filter: (s) => s.tracking !== 'individual' }],
      ['code', { value: `L-${year}-${String(n).padStart(2, '0')}` }],
      ['arrival_date', { value: today() }],
      ['age_at_arrival_days'],
      ['initial_headcount'],
      ['plot_id', { filter: isHousing }],
      ['purchase_cost', { hint: t('herd.purchaseHint') }],
      ['account_id', { label: t('herd.paidWith'), value: cashFirst(d, farmId) }],
      ['note'],
    ],
    // No price: nothing was paid, so no account.
    prepare: (f, row) => {
      if (!row.purchase_cost) delete row.account_id;
    },
    saved: t('herd.batchAdded'),
    after: (id) => go(`#/batch/${id}`)(),
  });
}

// A new animal (bought, a gift, or one already on the farm): the tag is proposed.
export function animalSheet(d, farmId, values = {}) {
  const individual = d.rows.species.filter((s) => s.farm_id === farmId && s.tracking !== 'batch');
  const sp = d.byId.species.get(values.species_id) || individual[0];
  const sh = newRecord(d, {
    table: 'animals',
    farmId,
    title: t('herd.newAnimal'),
    fields: [
      ['species_id', { filter: (s) => s.tracking !== 'batch' }],
      ['tag', { value: sp ? nextTag(d, farmId, sp, today().slice(0, 4)) : '', hint: t('herd.tagHint') }],
      ['sex', { value: 'female' }],
      ['origin', { value: 'bought' }],
      ['purchase_date', { value: today() }],
      ['purchase_cost', { hint: t('herd.purchaseHint') }],
      ['account_id', { label: t('herd.paidWith'), value: cashFirst(d, farmId) }],
      ['birth_date'],
      ['mother_id', { filter: (a) => a.sex === 'female' }],
      ['father_id', { filter: (a) => a.sex === 'male' }],
      ['line_colour_id', { hint: t('herd.lineHint') }],
      ['plot_id', { filter: isHousing }],
      ['pen'],
      ['note'],
    ],
    values,
    // Only a bought animal keeps its purchase; with no price there is no account.
    prepare: (f, row) => {
      if (row.origin !== 'bought') for (const c of PURCHASE_COLS) delete row[c];
      else if (!row.purchase_cost) delete row.account_id;
    },
    saved: t('herd.animalAdded'),
    after: (id) => go(`#/animal/${id}`)(),
    mount: (s) => parentPickers(d, s),
  });
  // The purchase fields show only for a bought animal.
  const originSel = sh.querySelector('[name=origin]');
  const showPurchase = () => PURCHASE_COLS.forEach((c) => sh.querySelector(`[name=${c}]`)?.closest('.field')?.classList.toggle('hidden', originSel.value !== 'bought'));
  originSel.addEventListener('change', showPurchase);
  showPurchase();
  // A new species or birth year proposes the next free tag of that letter and year.
  const spSel = sh.querySelector('[name=species_id]');
  const tagIn = sh.querySelector('[name=tag]');
  const born = sh.querySelector('[name=birth_date]');
  let auto = tagIn.value;
  const propose = () => {
    if (tagIn.value !== auto) return; // typed by hand: keep it
    const s = d.byId.species.get(spSel.value);
    if (!s) return;
    auto = tagIn.value = nextTag(d, farmId, s, (born.value || today()).slice(0, 4));
  };
  spSel.addEventListener('change', propose);
  born.addEventListener('change', propose);
}

// Mother and father are chosen by their photo, among the animals of the chosen species
// (also when the form comes back after "Correct").
function parentPickers(d, sh) {
  const spSel = sh.querySelector('[name=species_id]');
  const parents = ['mother_id', 'father_id'].map((c) => animalPicker(d, sh.querySelector(`[name=${c}]`), { species: () => spSel.value }));
  spSel.addEventListener('change', () => parents.forEach((p) => p?.refresh()));
}
