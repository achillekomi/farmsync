// Machines and equipment: one sheet per durable thing of the farm (generator, pump,
// grinder, motorbike, sprayer, tools, a building…) with its photo and where it is kept.
// The manager reports a breakdown (with a photo), a repair or a service with what it
// cost, the hours and the fuel of a run, a loss or a theft; the owner adds the machines,
// says one is sold or scrapped, and sees what it costs and is still worth. Calculations
// in shared/machines.js. Reached from Today > At the farm, and the Saturday control.
import { $, $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { pickSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { today, formatNumber, formatDate, formatMoney } from '../format.js';
import { roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { can, OWNER_EVENTS, WHY_EVENTS } from '../../shared/tables.js';
import { machinesOf, machineState, serviceState, machineRuns, totalHours, fuelChecks, machineCosts, machineValue, eventsOf, MACHINE_STATES } from '../../shared/machines.js';
import { newRecord } from '../ui/record.js';
import { rowName, colLabel } from '../ui/fields.js';
import { addPhotos, photosHtml, wirePhotos, proofHtml, wireProof } from '../ui/photos.js';
import { recordDetail } from './detail.js';
import { ui } from './animals.js';

const shownFarms = (d) => (ui.farm && d.farms.some((f) => f.id === ui.farm) ? d.farms.filter((f) => f.id === ui.farm) : d.farms);
const isOwner = (farmId) => can('machines', roleOn(farmId), 'update');
const stateClass = { working: 'done', broken: 'refused', missing: 'refused', gone: '' };
const stateHtml = (s) => `<span class="status ${stateClass[s]}">${esc(t(`machines.state.${s}`))}</span>`;
// Machines that run (and so have hours and fuel): not tools, not buildings.
const runs = (m) => !['hand_tools', 'building'].includes(m.kind);
// Events the manager must prove with a photo (the broken part, where it was kept).
const PHOTO_EVENTS = ['breakdown', 'lost', 'stolen'];
const byNewest = (a, b) => b.date.localeCompare(a.date) || (b.created_at || 0) - (a.created_at || 0);

function placeOf(d, m) {
  return [m.store_id && rowName(d, 'plots', d.byId.plots.get(m.store_id)), m.site_id && rowName(d, 'sites', d.byId.sites.get(m.site_id))].filter(Boolean).join(' · ');
}

// The service in plain words: due, or what is left before it.
function serviceText(sv, short = false) {
  if (!sv) return '';
  if (sv.due) return t('machines.serviceDue');
  const bits = [];
  if (sv.hoursLeft !== null) bits.push(t('machines.hoursLeft', { n: formatNumber(Math.max(0, sv.hoursLeft)) }));
  if (sv.nextDate) bits.push(t('machines.before', { date: formatDate(sv.nextDate) }));
  return short ? bits.join(', ') : t('machines.serviceIn', { when: bits.join(', ') });
}

export function startMachine(d) {
  const list = d.farms.filter((f) => can('machines', roleOn(f.id), 'create'));
  const chosen = list.find((f) => f.id === ui.farm) || (list.length === 1 && list[0]);
  if (chosen) return newMachineSheet(d, chosen.id);
  if (list.length) pickSheet(t('herd.whichFarm'), list.map((f) => [f.id, f.name]), null, (id) => newMachineSheet(d, id));
}

// ---------- list ----------

export function machinesView(d, content) {
  const farms = shownFarms(d).filter((f) => can('machines', roleOn(f.id), 'read'));
  const creatable = farms.some((f) => can('machines', roleOn(f.id), 'create'));
  setChrome({ title: t('machines.title'), back: true, fab: creatable ? { label: t('machines.new'), onClick: () => startMachine(d) } : null });
  const day = today();
  content.innerHTML = farms
    .map((farm) => {
      const owner = isOwner(farm.id);
      const groups = Object.fromEntries(MACHINE_STATES.map((s) => [s, []]));
      for (const m of machinesOf(d, farm.id)) groups[machineState(d, m).state].push(m);
      const row = (m) => {
        const st = machineState(d, m).state;
        const sv = st === 'working' || st === 'broken' ? serviceState(d, m, day) : null;
        const hours = runs(m) ? totalHours(d, m) : 0;
        const meta = [t(`enum.${m.kind}`), placeOf(d, m), hours ? t('machines.hoursN', { n: formatNumber(hours) }) : ''].filter(Boolean);
        return `<a class="card item" href="#/machine/${esc(m.id)}"><div class="item-body"><div class="item-title">${esc(m.name)}</div>
          <div class="meta">${meta.map((x) => `<span>${esc(x)}</span>`).join('')}${sv?.due || sv?.soon ? `<span class="late">${esc(serviceText(sv))}</span>` : ''}</div></div>
          ${st === 'working' ? '' : stateHtml(st)}${d.pending.has(m.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</a>`;
      };
      const section = (s) => (groups[s].length ? `<div class="group-title">${esc(t(`machines.group.${s}`))}</div><div class="list">${groups[s].map(row).join('')}</div>` : '');
      const any = MACHINE_STATES.some((s) => groups[s].length);
      return `${farms.length > 1 ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
        <p class="hint" style="margin:4px 4px 0">${esc(t(owner ? 'machines.introOwner' : 'machines.intro'))}</p>
        ${can('machines', roleOn(farm.id), 'create') ? `<button class="btn primary block big" style="margin-top:12px" data-new="${esc(farm.id)}">${icon('plus')}${esc(t('machines.new'))}</button>` : ''}
        ${MACHINE_STATES.map(section).join('')}
        ${any ? '' : `<p class="hint" style="margin:14px 4px 0">${esc(t(owner ? 'machines.noneOwner' : 'machines.none'))}</p>`}`;
    })
    .join('');
  content.onclick = null;
  $$('[data-new]', content).forEach((b) => (b.onclick = () => newMachineSheet(d, b.dataset.new)));
}

// ---------- one machine ----------

// The buttons offered for a machine in this state, to this person.
function actionsFor(d, m, state) {
  const role = roleOn(m.farm_id);
  if (!can('machine_events', role, 'create') || state === 'gone') return [];
  const owner = ['admin', 'owner'].includes(role);
  const list =
    state === 'broken'
      ? ['repaired', 'service', 'lost']
      : state === 'missing'
        ? ['found']
        : ['breakdown', 'service', ...(runs(m) ? ['run'] : []), 'lost'];
  if (owner) list.push('sold_off');
  return list;
}

export function machineView(d, id, content) {
  const m = d.byId.machines.get(id);
  setChrome({ title: m?.name || t('machines.title'), back: true });
  if (!m) return (content.innerHTML = `<div class="empty">${icon('gear')}<strong>${esc(t('herd.goneTitle'))}</strong></div>`);
  const day = today();
  const owner = isOwner(m.farm_id);
  const farm = d.farmMap.get(m.farm_id);
  const st = machineState(d, m);
  const sv = st.state === 'gone' || st.state === 'missing' ? null : serviceState(d, m, day);
  const hours = runs(m) ? totalHours(d, m) : 0;
  const year = `${day.slice(0, 4)}-01-01`;
  const costs = machineCosts(d, m, year);
  const value = owner ? machineValue(d, m, day) : null;
  const overFuel = fuelChecks(d, farm, m).filter((f) => f.over);
  const activity = m.species_id ? rowName(d, 'species', d.byId.species.get(m.species_id)) : m.crop_id ? rowName(d, 'crops', d.byId.crops.get(m.crop_id)) : '';
  const info = [
    [colLabel('machines', 'kind'), t(`enum.${m.kind}`)],
    m.brand_model && [colLabel('machines', 'brand_model'), m.brand_model],
    m.serial && [colLabel('machines', 'serial'), m.serial],
    placeOf(d, m) && [t('machines.place'), placeOf(d, m)],
    m.since_date && [colLabel('machines', 'since_date'), formatDate(m.since_date)],
    activity && [t('machines.activity'), activity],
    hours && [t('machines.hours'), t('machines.hoursN', { n: formatNumber(hours) })],
    m.pumps_water && [colLabel('machines', 'pumps_water'), t('common.yes')],
    m.fuel && [colLabel('machines', 'fuel'), t(`enum.${m.fuel}`)],
    owner && m.l_per_hour && [colLabel('machines', 'l_per_hour'), formatNumber(m.l_per_hour)],
    m.service_what && [colLabel('machines', 'service_what'), m.service_what],
    sv && [t('machines.service'), serviceText(sv, true)],
    sv?.last && [t('machines.lastService'), formatDate(sv.last.date)],
    m.note && [t('col.note'), m.note],
  ].filter(Boolean);
  const money = owner
    ? [
        value?.bought != null && [t('machines.bought'), `${formatMoney(value.bought)} · ${formatDate(value.date)}`],
        value && [t('machines.worth'), formatMoney(value.left)],
        value?.perMonth && [t('machines.perMonth'), t('machines.perMonthN', { n: formatMoney(value.perMonth), years: value.years })],
        !value && [t('machines.worth'), t('machines.worthUnknown')],
        [t('machines.repairsTotal'), formatMoney(costs.repairs)],
        costs.fuel > 0 && [t('machines.fuelTotal'), formatMoney(costs.fuel)],
        [t('machines.paidYear'), formatMoney(costs.since)],
      ].filter(Boolean)
    : [];
  const stateLine =
    st.state === 'broken'
      ? t('machines.brokenSince', { date: formatDate(st.since) })
      : st.state === 'missing'
        ? t(st.event.type === 'stolen' ? 'machines.stolenOn' : 'machines.lostOn', { date: formatDate(st.since) })
        : st.state === 'gone'
          ? t(st.event.type === 'sold_off' ? 'machines.soldOn' : 'machines.scrappedOn', { date: formatDate(st.since) })
          : '';
  const actions = actionsFor(d, m, st.state);
  const events = eventsOf(d, m.id).sort(byNewest);
  const pumpRuns = m.pumps_water ? machineRuns(d, m).filter((r) => r.table === 'fuel_log').length : 0;
  const eventRow = (e) => {
    const bits = [formatDate(e.date), e.hours ? t('machines.hoursN', { n: formatNumber(e.hours) }) : '', e.litres != null ? t('machines.litresN', { n: formatNumber(e.litres) }) : '', e.meter != null ? t('machines.meterN', { n: formatNumber(e.meter) }) : ''].filter(Boolean);
    return `<button class="row" data-ev="${esc(e.id)}"><span class="label">${esc(t(`enum.${e.type}`))}<small>${esc(bits.join(' · '))}${e.note ? ` · ${esc(e.note)}` : ''}</small></span>
      ${e.cost ? `<span class="value">− ${esc(formatMoney(e.cost))}</span>` : ''}${d.pending.has(e.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`;
  };
  content.innerHTML = `
    <div class="detail-title">${esc(m.name)}<small class="sub">${stateHtml(st.state)}</small></div>
    ${stateLine ? `<div class="callout${st.state === 'gone' ? '' : ' bad'}">${esc(stateLine)}${st.event?.note ? `<br><b>${esc(st.event.note)}</b>` : ''}</div>` : ''}
    ${sv?.due ? `<div class="callout bad" data-service-due>${esc(t('machines.serviceDueText', { what: m.service_what || t('machines.serviceWord') }))}</div>` : ''}
    ${owner && overFuel.length ? `<div class="callout bad" data-fuel-over>${esc(t('machines.fuelOver', { n: overFuel.length, date: formatDate(overFuel[overFuel.length - 1].event.date) }))}</div>` : ''}
    ${actions.length ? `<div class="tiles" style="margin-top:12px">${actions.map((a) => `<button class="card tile-btn" data-act="${a}">${icon({ breakdown: 'alert', repaired: 'check', service: 'gear', run: 'drop', lost: 'search', found: 'check', sold_off: 'coins' }[a])}<span>${esc(t(`machines.do.${a}`))}</span></button>`).join('')}</div>` : ''}
    <div class="card rows" style="margin-top:14px">${info.map(([l, v]) => `<div class="row"><span class="label">${esc(l)}</span><span class="value">${esc(v)}</span></div>`).join('')}</div>
    ${money.length ? `<div class="group-title">${esc(t('machines.money'))}</div><div class="card rows" data-machine-money>${money.map(([l, v]) => `<div class="row"><span class="label">${esc(l)}</span><span class="value">${esc(v)}</span></div>`).join('')}</div>${!m.investment_id ? `<p class="hint" style="margin:6px 4px 0">${esc(t('machines.linkHint'))}</p>` : ''}` : ''}
    ${photosHtml(d, 'machines', m.id, m.farm_id)}
    <div class="group-title">${esc(t('machines.history'))}</div>
    ${events.length ? `<div class="card rows" data-events>${events.map(eventRow).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('machines.noEvents'))}</p>`}
    ${pumpRuns ? `<p class="hint" style="margin:6px 4px 0">${esc(t('machines.pumpRuns', { n: pumpRuns }))}</p>` : ''}
    ${owner ? `<button class="btn quiet block" style="margin-top:18px" data-edit>${icon('edit')}${esc(t('machines.edit'))}</button>` : ''}`;
  content.onclick = null;
  wirePhotos(d, content, 'machines', m);
  $$('[data-act]', content).forEach(
    (b) =>
      (b.onclick = () => {
        const a = b.dataset.act;
        if (a === 'lost') pickSheet(t('machines.do.lost'), ['lost', 'stolen'].map((x) => [x, t(`enum.${x}`)]), null, (x) => eventSheet(d, m, x));
        else if (a === 'sold_off') pickSheet(t('machines.do.sold_off'), OWNER_EVENTS.map((x) => [x, t(`enum.${x}`)]), null, (x) => eventSheet(d, m, x));
        else eventSheet(d, m, a);
      })
  );
  $$('[data-ev]', content).forEach((b) => {
    b.onclick = () => {
      const e = d.byId.machine_events.get(b.dataset.ev);
      recordDetail(d, 'machine_events', e, { title: `${t(`enum.${e.type}`)} · ${m.name}`, hide: ['machine_id', 'type'] });
    };
  });
  const edit = $('[data-edit]', content);
  if (edit) edit.onclick = () => recordDetail(d, 'machines', m, { title: m.name });
}

// ---------- forms ----------

// A new machine (the owner): what it is, where it is kept, its service, its price.
export function newMachineSheet(d, farmId) {
  const held = { file: null };
  const farm = d.farmMap.get(farmId);
  newRecord(d, {
    table: 'machines',
    farmId,
    title: t('machines.new'),
    intro: `<p class="hint" style="margin-top:-8px">${esc(t('machines.newIntro'))}</p>`,
    fields: [
      ['name', { hint: t('machines.nameHint') }],
      ['kind'],
      ['brand_model'],
      ['serial'],
      ['site_id'],
      ['store_id', { filter: (p) => p.kind === 'store' }],
      ['since_date'],
      ['species_id', { label: t('money.activitySpecies'), hint: t('machines.activityHint') }],
      ...(farm?.module_crops !== 0 ? [['crop_id', { label: t('money.activityCrop') }]] : []),
      ['pumps_water'],
      ['fuel'],
      ['l_per_hour'],
      ['service_every_hours'],
      ['service_every_days'],
      ['service_what'],
      ['investment_id', { hint: t('machines.investmentHint') }],
      ['opening_value'],
      ['note'],
    ],
    extra: proofHtml(t('machines.photo'), t('machines.photoHint')),
    mount: (sh) => wireProof(sh, held, t('machines.photo')),
    saved: t('machines.saved'),
    after: async (id) => {
      if (held.file) await addPhotos('machines', { id, farm_id: farmId }, [held.file]);
      location.hash = `#/machine/${id}`;
    },
  });
}

// What happened to the machine. The fields follow the kind of event; a breakdown, a
// loss or a theft needs a photo from the manager, and a reason from everyone.
export function eventSheet(d, m, type) {
  const farmId = m.farm_id;
  const role = roleOn(farmId);
  const mustProve = PHOTO_EVENTS.includes(type) && !can('machine_events', role, 'update');
  const held = { file: null };
  const why = WHY_EVENTS.includes(type);
  const paid = ['repaired', 'service', 'run'].includes(type);
  const fields = [
    ['date', { value: today() }],
    ...(type === 'run' ? [['hours', { hint: t('machines.hoursHint') }], ['litres', { hint: t('machines.litresHint') }]] : []),
    ...(['run', 'service'].includes(type) && runs(m) ? [['meter', { hint: t('machines.meterHint') }]] : []),
    ...(paid ? [['cost', { label: t(type === 'run' ? 'machines.fuelCost' : 'machines.cost') }], ['account_id', { hint: t('machines.accountHint') }]] : []),
    ['note', { label: t(`machines.note.${type}`), required: why, value: type === 'service' ? m.service_what || null : null }],
  ];
  const photo = PHOTO_EVENTS.includes(type) || ['repaired', 'service'].includes(type);
  newRecord(d, {
    table: 'machine_events',
    farmId,
    title: `${t(`machines.do.${type}`)} · ${m.name}`,
    intro: `<p class="hint" style="margin-top:-8px">${esc(t(`machines.intro.${type}`))}</p>`,
    fields,
    fixed: { machine_id: m.id, type },
    extra: photo ? proofHtml(t(`machines.photo.${PHOTO_EVENTS.includes(type) ? type : 'receipt'}`), t(mustProve ? 'machines.photoRequired' : 'machines.photoOptional')) : '',
    mount: (sh) => photo && wireProof(sh, held, t('machines.photo')),
    prepare: () => {
      if (mustProve && !held.file) throw Object.assign(new Error('photo'), { code: 'machine_photo_required' });
    },
    summary: () => (held.file ? [[t('photos.title'), t('tasks.photoTaken')]] : []),
    saved: t(`machines.saved.${type}`),
    after: async (id) => {
      if (held.file) await addPhotos('machine_events', { id, farm_id: farmId }, [held.file]);
    },
  });
}

// The Saturday check: seen and working, in one tap (the owner, on the farm).
export async function markSeen(m) {
  await mutate('machine_events', uuid(), { farm_id: m.farm_id, machine_id: m.id, date: today(), type: 'seen' });
  toast(t('machines.seenSaved', { name: m.name }));
}
