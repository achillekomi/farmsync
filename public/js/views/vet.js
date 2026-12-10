// The vet's visits: who came, for which batch, animal or species, what he found and
// prescribed, his fee (paid from an account: it counts in the cost of what he saw, in
// the accounts and in the accountant's journal), the next visit. The manager adds a
// visit with a photo of the bill or the prescription and never changes it.
import { $, $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { openSheet, pickSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { today, formatDate, formatMoney, relTime } from '../format.js';
import { userName } from '../data.js';
import { roleOn } from '../auth.js';
import { can } from '../../shared/tables.js';
import { visitsOf, targetOf } from '../../shared/vet.js';
import { newRecord, editRecord, detailRows } from '../ui/record.js';
import { rowName } from '../ui/fields.js';
import { photosHtml, wirePhotos, addPhotos, proofHtml, wireProof } from '../ui/photos.js';
import { deleteSheet, historyHtml } from './history.js';
import { reportsBlockHtml, wireReports } from './reports.js';
import { payAccount } from './money.js';

const DETAIL_COLS = ['date', 'vet_name', 'vet_phone', 'batch_id', 'animal_id', 'species_id', 'reason', 'diagnosis', 'prescription', 'fee', 'account_id', 'next_visit', 'note'];
const farmsWhere = (d, op) => d.farms.filter((f) => can('vet_visits', roleOn(f.id), op));
export const vetFarms = (d) => farmsWhere(d, 'read').filter((f) => d.rows.vet_visits.some((v) => v.farm_id === f.id) || can('vet_visits', roleOn(f.id), 'create'));

// What the visit was about: the batch or animal seen, else the species, else the farm.
function aboutText(d, v) {
  const target = targetOf(d, v);
  if (target) return target.code || target.tag;
  return v.species_id ? rowName(d, 'species', d.byId.species.get(v.species_id)) : t('vet.wholeFarm');
}

export function visitRow(d, v) {
  const bits = [aboutText(d, v), v.diagnosis || v.reason].filter(Boolean);
  const flag = d.rows.correction_requests.some((r) => r.record_id === v.id && r.status === 'open');
  return `<button class="row" data-visit="${esc(v.id)}"><span class="label"><b>${esc(v.vet_name)}</b> ${esc(formatDate(v.date))}${flag ? ` ${icon('flag')}` : ''}
    <small>${esc(bits.join(' · '))}${v.next_visit ? ` · ${esc(t('vet.nextOn', { date: formatDate(v.next_visit) }))}` : ''}</small></span>
    ${v.fee ? `<span class="value">${esc(formatMoney(v.fee))}</span>` : ''}${d.pending.has(v.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`;
}

// The visits of a batch or an animal, on its page.
export function visitsHtml(d, key, id) {
  const list = visitsOf(d, key, id);
  return list.length ? `<div class="group-title">${esc(t('vet.title'))}</div><div class="card rows">${list.map((v) => visitRow(d, v)).join('')}</div>` : '';
}
export function wireVisits(d, el) {
  $$('[data-visit]', el).forEach((b) => (b.onclick = () => visitDetail(d, d.byId.vet_visits.get(b.dataset.visit))));
}

// Every visit of the farms, newest first, with the next visits planned.
export function vetView(d, content) {
  setChrome({ title: t('vet.title'), back: true });
  const farms = vetFarms(d);
  if (!farms.length) {
    content.innerHTML = `<div class="empty">${icon('paw')}<strong>${esc(t('vet.noneTitle'))}</strong>${esc(t('vet.noneText'))}</div>`;
    return;
  }
  const day = today();
  content.innerHTML = farms
    .map((farm) => {
      const list = d.rows.vet_visits.filter((v) => v.farm_id === farm.id).sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || 0) - (a.created_at || 0));
      const next = list.filter((v) => v.next_visit && v.next_visit >= day).sort((a, b) => a.next_visit.localeCompare(b.next_visit));
      return `${farms.length > 1 ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
        <p class="hint" style="margin:0 4px 12px">${esc(t('vet.explain'))}</p>
        <a class="btn block" style="margin-bottom:10px" href="#/health/${esc(farm.id)}">${icon('file')}${esc(t('health.open'))}</a>
        <a class="btn block" style="margin-bottom:10px" href="#/register/pharmacy/${esc(farm.id)}">${icon('file')}${esc(t('pharma.open'))}</a>
        ${can('vet_visits', roleOn(farm.id), 'create') ? `<button class="btn primary block big" data-new="${esc(farm.id)}">${icon('plus')}${esc(t('vet.new'))}</button>` : ''}
        ${next.length ? `<div class="group-title">${esc(t('vet.next'))}</div><div class="card rows">${next.map((v) => `<div class="row"><span class="label">${esc(formatDate(v.next_visit))}<small>${esc(`${v.vet_name} · ${aboutText(d, v)}`)}</small></span></div>`).join('')}</div>` : ''}
        <div class="group-title">${esc(t('vet.past'))}</div>
        ${list.length ? `<div class="card rows">${list.slice(0, 50).map((v) => visitRow(d, v)).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('vet.none'))}</p>`}`;
    })
    .join('');
  content.onclick = (e) => {
    const b = e.target.closest('[data-new]');
    if (b) return visitSheet(d, b.dataset.new);
    const v = e.target.closest('[data-visit]');
    if (v) visitDetail(d, d.byId.vet_visits.get(v.dataset.visit));
  };
}

// A visit of the vet. From a batch or an animal, it is about that one (fixed); from the
// list, the person may choose a batch, an animal or a species, or nothing (the farm).
export function visitSheet(d, farmId, values = {}) {
  const fromRecord = values.batch_id || values.animal_id;
  const mustProve = !can('vet_visits', roleOn(farmId), 'update');
  const held = { file: null };
  const last = d.rows.vet_visits.filter((v) => v.farm_id === farmId).sort((a, b) => b.date.localeCompare(a.date))[0];
  const label = t('vet.photo');
  newRecord(d, {
    table: 'vet_visits',
    farmId,
    title: t('vet.new'),
    intro: `<p class="hint" style="margin-top:-8px">${esc(t('vet.formExplain'))}</p>`,
    fields: [
      ['date', { value: today() }],
      ['vet_name', { value: last?.vet_name }],
      ['vet_phone', { value: last?.vet_name ? last.vet_phone : null }],
      ...(fromRecord
        ? []
        : [
            ['batch_id', { filter: (b) => b.status === 'active' }],
            ['animal_id', { filter: (a) => !a.status || a.status === 'present' }],
            ['species_id', { hint: t('vet.aboutHint') }],
          ]),
      ['reason'],
      ['diagnosis'],
      ['prescription', { hint: t('vet.prescriptionHint') }],
      ['fee', { hint: t('vet.feeHint') }],
      ['account_id', { label: t('herd.paidWith'), filter: payAccount(farmId) }],
      ['next_visit', { max: '9999-12-31' }],
      ['note'],
    ],
    fixed: fromRecord ? values : {},
    extra: proofHtml(label, t(mustProve ? 'vet.photoHint' : 'vet.photoOptional')),
    mount: (sh) => wireProof(sh, held, label),
    prepare: (f, row) => {
      // The species follows the batch or the animal.
      const target = targetOf(d, row);
      if (target) row.species_id = target.species_id;
      if (mustProve && row.fee > 0 && !held.file) throw Object.assign(new Error('photo'), { code: 'visit_photo_required' });
      return held.file ? [held.file] : [];
    },
    saved: t('vet.saved'),
    after: async (id, row, files) => {
      if (files?.length) await addPhotos('vet_visits', { id, farm_id: farmId }, files, null);
    },
  });
}

// "New visit" from somewhere without a farm (several farms): pick the farm first.
export function newVisit(d) {
  const list = farmsWhere(d, 'create');
  if (list.length === 1) return visitSheet(d, list[0].id);
  pickSheet(t('herd.whichFarm'), list.map((f) => [f.id, f.name]), null, (id) => visitSheet(d, id));
}

export function visitDetail(d, v) {
  if (!v) return;
  const role = roleOn(v.farm_id);
  const cols = DETAIL_COLS.filter((c) => v[c] !== null && v[c] !== undefined && v[c] !== '');
  const target = targetOf(d, v);
  const sh = openSheet(
    `<h3>${esc(t('vet.visit'))}, ${esc(formatDate(v.date))}</h3>
     <div class="card rows">${detailRows(d, 'vet_visits', v, cols)}</div>
     ${target ? `<div class="card rows" style="margin-top:12px"><a class="row" href="#/${v.batch_id ? 'batch' : 'animal'}/${esc(target.id)}"><span class="label">${esc(target.code || target.tag)}</span>${icon('chev')}</a></div>` : ''}
     <p class="hint" style="margin:10px 4px 0">${esc(t('herd.createdBy', { who: userName(d, v.created_by), when: relTime(v.created_at) }))}</p>
     ${photosHtml(d, 'vet_visits', v.id, v.farm_id)}
     ${reportsBlockHtml(d, 'vet_visits', v.id, v.farm_id)}
     ${historyHtml(d, 'vet_visits', v.id)}
     ${can('vet_visits', role, 'delete') ? `<button class="btn danger block" style="margin-top:16px" data-del>${esc(t('vet.delete'))}</button>` : ''}`
  );
  $$('[data-edit]', sh).forEach((b) => (b.onclick = () => editRecord(d, 'vet_visits', v, [[b.dataset.edit, b.dataset.edit === 'account_id' ? { filter: payAccount(v.farm_id) } : {}]])));
  const del = $('[data-del]', sh);
  if (del) del.onclick = () => deleteSheet('vet_visits', v.id, `${t('vet.visit')}, ${formatDate(v.date)}`, () => toast(t('vet.deleted')));
  wirePhotos(d, sh, 'vet_visits', v);
  wireReports(d, sh, 'vet_visits', v);
}
