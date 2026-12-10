// The owner's Saturday control: what needs his eye (bags, feed exits without bag or
// photos, count gaps, weighing gaps), the bags handed over and their check, counting
// the stock, a control weighing, and handing over next week's feed in numbered bags.
// The manager never receives any of this (the server filters it out).
import { $, $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { openSheet, closeSheet, pickSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { today, formatNumber, formatDate, formatMoney } from '../format.js';
import { currentUser } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { ENUMS } from '../../shared/tables.js';
import { addDays, isActiveBatch, isPresent } from '../../shared/livestock.js';
import { feedControl, bagsOf, bagState, handoverPlan, nextBagNumber, BAG_KG } from '../../shared/stock.js';
import { controlFarms, movementSheet, movementDetail, qtyText } from './stock.js';
import { controlSheet, eventDetail, eggDetail } from './herd.js';
import { ui } from './animals.js';
import { entryAlerts, lowPriceSales } from '../../shared/report.js';
import { tasksToReview, taskState, staffChecks, rollCallDays, callPicks } from '../../shared/worktasks.js';
import { rollDaySheet, staffFlagText, callSheet } from './staff.js';
import { machinesToSee, machineState } from '../../shared/machines.js';
import { markSeen, eventSheet as machineEventSheet } from './machines.js';
import { spoilAlerts, storeLossAlerts, harvestChecks } from '../../shared/stores.js';
import { moneyDetail } from './money.js';

// Four weeks back: last Saturday's control and anything left from the ones before.
const SINCE_DAYS = 28;

// Animal records that look wrong (origin, birth date, purchase), each opening the record.
function entriesBlock(d, farm) {
  const list = entryAlerts(d, farm, t);
  if (!list.length) return '';
  return `<div class="group-title">${esc(t('control.entries'))}</div>
    <div class="card rows" data-entries>${list.map((a) => `<a class="row" href="${esc(a.href)}"><span class="label">${icon('alert')} ${esc(a.text)}</span>${icon('chev')}</a>`).join('')}</div>`;
}

// Day labourers' tasks finished and waiting for the owner, each opening the task.
function tasksBlock(d, farm) {
  const list = tasksToReview(d, farm.id);
  if (!list.length) return '';
  return `<div class="group-title">${esc(t('tasks.toReview'))}</div>
    <div class="card rows" data-tasks>${list
      .map((x) => {
        const n = taskState(d, x).flags.length;
        return `<a class="row" href="#/task/${esc(x.id)}"><span class="label">${esc(x.title)}<small>${esc(formatDate(x.date))}${n ? ` · ${esc(t('tasks.flagsN', { n }))}` : ''}</small></span>${icon('chev')}</a>`;
      })
      .join('')}</div>`;
}

// The machines to look at on the farm: nothing recorded on them this week. One tap says
// it was seen and works; "Broken" opens the breakdown form.
function machinesBlock(d, farm, day) {
  const list = machinesToSee(d, farm.id, day);
  if (!list.length) return '';
  return `<div class="group-title">${esc(t('machines.toSee'))}</div>
    <p class="hint" style="margin:0 4px 8px">${esc(t('machines.toSeeHint'))}</p>
    <div class="card rows" data-machines-to-see>${list
      .map((m) => {
        const broken = machineState(d, m).state === 'broken';
        return `<div class="row"><a class="label" href="#/machine/${esc(m.id)}">${esc(m.name)}<small${broken ? ' class="late"' : ''}>${esc(broken ? t('machines.state.broken') : t(`enum.${m.kind}`))}</small></a>
          <button class="btn quiet small" data-seen="${esc(m.id)}">${icon('check')}${esc(t(broken ? 'machines.stillBroken' : 'machines.seenOk'))}</button>
          ${broken ? '' : `<button class="btn quiet small" data-broken="${esc(m.id)}">${esc(t('machines.state.broken'))}</button>`}</div>`;
      })
      .join('')}</div>`;
}

// Harvests and stores: products about to spoil, losses in a store, harvests without
// their photo or photographed far away, fields that gave much less than expected.
function harvestBlock(d, farm, day) {
  const unit = (a) => (a.unit?.kg ? 'kg' : '');
  const lines = [
    ...spoilAlerts(d, farm.id, day).map((a) => [`#/item/${a.item.id}`, t(`stores.${a.code}`, { name: a.item.name, qty: formatNumber(a.qty), unit: unit(a), date: formatDate(a.until) }), a.store?.name || '']),
    ...storeLossAlerts(d, farm.id, day).map((a) => [`#/item/${a.item.id}`, t('stores.lossLine', { name: a.item.name, qty: formatNumber(a.lost), unit: unit(a), pct: a.pct, store: a.store?.name || '?' }), '']),
    ...harvestChecks(d, farm.id, addDays(day, -SINCE_DAYS)).map((a) =>
      a.code === 'low_yield'
        ? [`#/cycle/${a.cycle.id}`, t('stores.lowYieldLine', { code: a.cycle.code, n: formatNumber(a.perHa, 0), expected: formatNumber(a.expected, 0), pct: a.pct }), '']
        : [`#/cycle/${a.harvest.cycle_id}`, t(`stores.${a.code}`, { name: d.byId.items.get(a.harvest.item_id)?.name || '?', m: formatNumber(a.m ?? 0, 0) }), formatDate(a.date)]
    ),
  ];
  if (!lines.length) return '';
  return `<div class="group-title">${esc(t('stores.control'))}</div>
    <div class="card rows" data-harvest-control>${lines.map(([href, text, sub]) => `<a class="row" href="${esc(href)}"><span class="label">${icon('alert')} ${esc(text)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>${icon('chev')}</a>`).join('')}</div>`;
}

// The day labourers: are they really on the farm? What to look at (roll calls without
// the group photo or with fewer people on it, workers without a photo of their face,
// calls answered "not there"), this week's surprise calls, and the last roll calls.
function staffBlock(d, farm, day) {
  const since = addDays(day, -SINCE_DAYS);
  const checks = staffChecks(d, farm.id, since, day);
  const picks = callPicks(d, farm.id, day);
  const days = rollCallDays(d, farm.id, addDays(day, -6), day);
  if (!checks.length && !picks.length && !days.length) return '';
  const href = (c) => (c.worker ? `#/worker/${c.worker.id}` : '');
  const line = (c) =>
    c.roll
      ? `<button class="row" data-roll-day="${esc(c.date)}"><span class="label">${icon('alert')} ${esc(staffFlagText(c))}<small>${esc(formatDate(c.date))}</small></span>${icon('chev')}</button>`
      : `<a class="row" href="${esc(href(c))}"><span class="label">${icon('alert')} ${esc(staffFlagText(c))}<small>${esc(formatDate(c.date))}</small></span>${icon('chev')}</a>`;
  const dayLine = (r) => {
    const status = r.flags.length ? `<span class="status refused">${esc(t('staff.toLook'))}</span>` : r.photos.length ? `<span class="status done">${esc(t('staff.photoOk'))}</span>` : '';
    const sub = [t('staff.markedN', { n: r.marked.length }), r.counted !== null ? t('staff.peopleSeen', { n: r.counted }) : ''].filter(Boolean).join(' · ');
    return `<button class="row" data-roll-day="${esc(r.date)}"><span class="label">${esc(formatDate(r.date))}<small>${esc(sub)}</small></span>${status}${icon('chev')}</button>`;
  };
  return `<div class="group-title">${esc(t('staff.control'))}</div>
    ${checks.length ? `<div class="card rows" data-staff-checks>${checks.map(line).join('')}</div>` : ''}
    ${picks.length ? `<div class="group-title">${esc(t('calls.thisWeek'))}</div><p class="hint" style="margin:0 4px 8px">${esc(t('calls.hint'))}</p>
      <div class="card rows" data-calls>${picks.map((x, i) => `<button class="row" data-call="${esc(farm.id)}:${i}"><span class="label">${esc(x.worker.name)}<small>${esc(t('calls.ask', { date: formatDate(x.day) }))}</small></span>${icon('chev')}</button>`).join('')}</div>` : ''}
    ${days.length ? `<div class="group-title">${esc(t('staff.lastRollCalls'))}</div><div class="card rows" data-roll-days>${days.map(dayLine).join('')}</div>` : ''}`;
}

// Sales well under the reference price, with the manager's reason (shared/prices.js).
function priceBlock(d, farm, day) {
  const list = lowPriceSales(d, farm.id, addDays(day, -SINCE_DAYS), day);
  if (!list.length) return '';
  return `<div class="group-title">${esc(t('prices.control'))}</div>
    <div class="card rows" data-low-prices>${list
      .map((x) => `<button class="row" data-sale="${esc(x.sale.id)}"><span class="label">${icon('alert')} ${esc(t('prices.lowLine', { item: x.item.name, price: formatMoney(x.sale.unit_price), ref: formatMoney(x.ref.price), pct: x.pct }))}<small${x.reason ? '' : ' class="late"'}>${esc(`${formatDate(x.sale.date)} · ${x.reason ? t('prices.why', { reason: x.reason }) : t('prices.noReason')}`)}</small></span>${icon('chev')}</button>`)
      .join('')}</div>`;
}

export function controlView(d, content) {
  setChrome({ title: t('control.screen'), back: true });
  const all = controlFarms(d);
  const farms = all.filter((f) => !ui.farm || f.id === ui.farm);
  if (!farms.length) {
    content.innerHTML = `<div class="empty">${icon('check')}<strong>${esc(t('control.ownerOnly'))}</strong></div>`;
    return;
  }
  const day = today();
  content.innerHTML = farms
    .map((farm) => {
      const alerts = feedControl(d, farm.id, addDays(day, -SINCE_DAYS), day);
      const bags = bagsOf(d, farm.id).filter((b) => b.handover_date >= addDays(day, -21) || !b.state).reverse();
      return `<div data-farm="${esc(farm.id)}">${farms.length > 1 ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
        <div class="actions" style="margin-top:8px">
          <button class="btn primary block big" data-handover="${esc(farm.id)}">${icon('plus')}${esc(t('bags.handover'))}</button>
          <button class="btn quiet block" data-count="${esc(farm.id)}">${esc(t('control.count'))}</button>
          <button class="btn quiet block" data-weigh="${esc(farm.id)}">${icon('scale')}${esc(t('control.add'))}</button>
        </div>
        <div class="group-title">${esc(t('control.toCheck'))}</div>
        ${alerts.length ? `<div class="card rows">${alerts.map((a, i) => alertRow(d, a, `${farm.id}:${i}`)).join('')}</div>` : `<div class="callout">${esc(t('control.nothing'))}</div>`}
        ${tasksBlock(d, farm)}
        ${staffBlock(d, farm, day)}
        ${machinesBlock(d, farm, day)}
        ${harvestBlock(d, farm, day)}
        ${priceBlock(d, farm, day)}
        ${entriesBlock(d, farm)}
        <div class="group-title">${esc(t('bags.title'))}</div>
        ${bags.length ? `<div class="card rows">${bags.map((b) => bagRow(d, b)).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('bags.none'))}</p>`}</div>`;
    })
    .join('');
  content.onclick = null;
  const alertsOf = Object.fromEntries(farms.map((f) => [f.id, feedControl(d, f.id, addDays(day, -SINCE_DAYS), day)]));
  $$('[data-alert]', content).forEach(
    (b) =>
      (b.onclick = () => {
        const [fid, i] = b.dataset.alert.split(':');
        openAlert(d, alertsOf[fid][Number(i)]);
      })
  );
  const picksOf = Object.fromEntries(farms.map((f) => [f.id, callPicks(d, f.id, day)]));
  $$('[data-call]', content).forEach((b) => {
    const [fid, i] = b.dataset.call.split(':');
    b.onclick = () => callSheet(d, fid, picksOf[fid][Number(i)]);
  });
  $$('[data-roll-day]', content).forEach((b) => (b.onclick = () => rollDaySheet(d, b.closest('[data-farm]')?.dataset.farm || farms[0].id, b.dataset.rollDay)));
  $$('[data-sale]', content).forEach((b) => (b.onclick = () => moneyDetail(d, 'sales', d.byId.sales.get(b.dataset.sale))));
  $$('[data-seen]', content).forEach((b) => (b.onclick = () => markSeen(d.byId.machines.get(b.dataset.seen))));
  $$('[data-broken]', content).forEach((b) => (b.onclick = () => machineEventSheet(d, d.byId.machines.get(b.dataset.broken), 'breakdown')));
  $$('[data-bag]', content).forEach((b) => (b.onclick = () => bagSheet(d, d.byId.feed_bags.get(b.dataset.bag))));
  $$('[data-handover]', content).forEach((b) => (b.onclick = () => handoverSheet(d, b.dataset.handover)));
  $$('[data-count]', content).forEach((b) => (b.onclick = () => countChooser(d, b.dataset.count)));
  $$('[data-weigh]', content).forEach((b) => (b.onclick = () => weighChooser(d, b.dataset.weigh)));
}

// One alert, in plain words.
function alertText(d, a) {
  const item = (id) => d.byId.items.get(id)?.name || '?';
  const target = (m) => (m.batch_id ? d.byId.batches.get(m.batch_id)?.code : d.byId.animals.get(m.animal_id)?.tag) || '?';
  switch (a.code) {
    case 'exit_no_bag':
    case 'exit_no_photo':
      return t(`fc.${a.code}`, { qty: qtyText(d, a.movement), item: item(a.movement.item_id), name: target(a.movement) });
    case 'exit_unknown_bag':
      return t('fc.exit_unknown_bag', { n: a.bag, qty: qtyText(d, a.movement), name: target(a.movement) });
    case 'count_gap':
      return t('fc.count_gap', { item: a.item.name, counted: formatNumber(a.count.counted), expected: formatNumber(a.count.before), pct: a.count.pct === null ? '—' : a.count.pct });
    case 'ration_low':
    case 'ration_high':
      return t(`fc.${a.code}`, {
        name: a.target === 'batches' ? a.row.code : t('report.speciesAnimals', { name: a.row.name, n: a.count }),
        given: formatNumber(a.given),
        planned: formatNumber(a.planned),
        gap: a.pct,
      });
    case 'side_exit': {
      const what = [t(a.noPhoto ? 'fc.noPhoto' : 'fc.withPhoto'), a.noNote ? t('fc.noNote') : a.movement.note].join(' · ');
      return t('fc.side_exit', { type: t(`stock.type.${a.movement.type}`), qty: qtyText(d, a.movement), item: item(a.movement.item_id), what });
    }
    case 'sold_in_withdrawal':
      return t('fc.sold_in_withdrawal', { name: a.target === 'batches' ? a.row.code : a.row.tag, date: formatDate(a.until) });
    case 'broken_no_photo':
      return t('fc.broken_no_photo', { n: formatNumber(a.collection.eggs_broken), name: a.row?.code || '?' });
    case 'headcount_gap':
      return t('fc.headcount_gap', { name: a.row.code, n: formatNumber(a.counted), expected: formatNumber(a.expected), gap: a.gap > 0 ? `+${a.gap}` : a.gap });
    case 'late_entry':
      return t('fc.late_entry', { what: lateWhat(d, a), date: formatDate(a.row.date), n: a.late });
    case 'count_due':
      return t(a.last ? 'fc.count_due' : 'fc.count_never', { item: a.item.name, date: formatDate(a.last) });
    case 'headcount_due':
      return t(a.last ? 'fc.headcount_due' : 'fc.headcount_never', { name: a.row.code, date: formatDate(a.last) });
    case 'weighing_gap':
      return t('fc.weighing_gap', { name: a.target === 'batches' ? a.row.code : a.row.tag, gap: a.gap > 0 ? `+${a.gap}` : a.gap });
    case 'growth_no_cause':
      return t('fc.growth_no_cause', { name: a.target === 'batches' ? a.row.code : a.row.tag, kg: formatNumber(a.kg), expected: formatNumber(a.expected), gap: a.gap });
    case 'scale_gap':
    case 'scale_unreadable':
    case 'weighing_no_photo':
      return t(`fc.${a.code}`, {
        name: a.target === 'batches' ? a.row.code : a.row.tag,
        typed: formatNumber(a.event.average_weight_kg),
        read: formatNumber(a.check.readKg),
        gap: a.check.gap > 0 ? `+${a.check.gap}` : a.check.gap,
      });
    default:
      return t(`fc.${a.code}`, { n: a.bag, left: formatNumber(Math.abs(a.left)), taken: formatNumber(a.taken) });
  }
}
// What an entry recorded late was: "Mort (B-01)", "Perte : 2 sacs d'aliment"…
function lateWhat(d, a) {
  const r = a.row;
  if (a.table === 'livestock_events') return `${t(`enum.${r.type}`)} (${(r.batch_id ? d.byId.batches.get(r.batch_id)?.code : d.byId.animals.get(r.animal_id)?.tag) || '?'})`;
  if (a.table === 'stock_movements') return `${t(`stock.type.${r.type}`)} : ${qtyText(d, r)} ${d.byId.items.get(r.item_id)?.name || ''}`;
  if (a.table === 'attendance') return t('fc.lateDays', { name: d.byId.workers.get(r.worker_id)?.name || '?' });
  return t('fc.lateEggs', { name: d.byId.batches.get(r.batch_id)?.code || '?' });
}
const alertRow = (d, a, key) =>
  `<button class="row" data-alert="${esc(key)}"><span class="label">${esc(alertText(d, a))}<small>${esc(formatDate(a.date))}</small></span>${icon('alert')}${icon('chev')}</button>`;

function openAlert(d, a) {
  if (!a) return;
  if (a.movement) return movementDetail(d, a.movement);
  if (a.sale) return moneyDetail(d, 'sales', a.sale);
  if (a.collection) return eggDetail(d, a.collection);
  if (a.code === 'late_entry') {
    if (a.table === 'stock_movements') return movementDetail(d, a.row);
    if (a.table === 'livestock_events') return eventDetail(d, a.row);
    if (a.table === 'attendance') return (location.hash = `#/worker/${a.row.worker_id}`);
    return eggDetail(d, a.row);
  }
  if (a.code === 'count_due') return (location.hash = `#/item/${a.item.id}`);
  if (a.code === 'headcount_due') return (location.hash = `#/batch/${a.row.id}`);
  if (a.event) return eventDetail(d, a.event);
  if (a.code === 'count_gap') return (location.hash = `#/item/${a.item.id}`);
  if (a.target === 'batches' && (a.code === 'ration_low' || a.code === 'ration_high')) return (location.hash = `#/batch/${a.row.id}`);
  if (a.target === 'species') return (location.hash = '#/animals');
  if (a.code === 'weighing_gap') return (location.hash = `#/${a.target === 'batches' ? 'batch' : 'animal'}/${a.row.id}`);
  if (a.row) return bagSheet(d, a.row);
}

function bagRow(d, b) {
  const st = bagState(d, b);
  const bits = [d.byId.items.get(b.feed_id)?.name || '?', t('bags.handedOn', { date: formatDate(b.handover_date) })];
  if (st.openedOn) bits.push(t('bags.opened', { date: formatDate(st.openedOn) }));
  bits.push(t('bags.takenLeft', { taken: formatNumber(st.taken), left: formatNumber(st.left) }));
  const cls = st.problems.length ? 'refused' : b.state ? 'done' : 'pending';
  return `<button class="row" data-bag="${esc(b.id)}"><span class="label"><b>${esc(t('bags.no', { n: b.bag_number }))}</b><small>${esc(bits.join(' · '))}</small></span>
    <span class="status ${cls}">${esc(b.state ? t(`enum.${b.state}`) : t('bags.toCheck'))}</span>${icon('chev')}</button>`;
}

// Saturday check of one bag: full, opened, returned empty, missing.
function bagSheet(d, bag) {
  if (!bag) return;
  const st = bagState(d, bag);
  openSheet(
    `<h3>${esc(t('bags.no', { n: bag.bag_number }))}</h3>
     <p class="hint" style="margin-top:-8px">${esc(t('bags.checkExplain'))}</p>
     <div class="card rows">
       <div class="row"><span class="label">${esc(t('col.feed_id'))}</span><span class="value">${esc(d.byId.items.get(bag.feed_id)?.name || '?')}</span></div>
       <div class="row"><span class="label">${esc(t('col.weight_kg'))}</span><span class="value">${esc(t('stock.kg', { n: formatNumber(bag.weight_kg) }))}</span></div>
       <div class="row"><span class="label">${esc(t('bags.taken'))}</span><span class="value">${esc(t('stock.kg', { n: formatNumber(st.taken) }))}</span></div>
       <div class="row"><span class="label">${esc(t('bags.left'))}</span><span class="value"><b>${esc(t('stock.kg', { n: formatNumber(st.left) }))}</b></span></div>
       ${bag.handed_over_by ? `<div class="row"><span class="label">${esc(t('col.handed_over_by'))}</span><span class="value">${esc(bag.handed_over_by)}</span></div>` : ''}
     </div>
     ${st.problems.length ? `<div class="callout bad" style="margin-top:12px">${st.problems.map((p) => esc(t(`fc.${p}`, { n: bag.bag_number, left: formatNumber(Math.abs(st.left)), taken: formatNumber(st.taken) }))).join('<br>')}</div>` : ''}
     ${st.exits.length ? `<div class="group-title">${esc(t('bags.exits'))}</div><div class="card rows">${st.exits.map((m) => `<button class="row" data-move="${esc(m.id)}"><span class="label">${esc(formatDate(m.date))}<small>${esc(qtyText(d, m))}</small></span>${icon('chev')}</button>`).join('')}</div>` : ''}
     <div class="group-title">${esc(t('bags.stateNow'))}</div>
     <div class="segmented bag-state">${ENUMS.bag_state.map((s) => `<button data-state="${s}" aria-pressed="${bag.state === s}">${esc(t(`enum.${s}`))}</button>`).join('')}</div>`,
    (sh) => {
      $$('[data-state]', sh).forEach(
        (b) =>
          (b.onclick = async () => {
            await mutate('feed_bags', bag.id, { state: b.dataset.state, check_date: today() });
            closeSheet();
            toast(t('bags.checked', { n: bag.bag_number }));
          })
      );
      $$('[data-move]', sh).forEach((b) => (b.onclick = () => movementDetail(d, d.byId.stock_movements.get(b.dataset.move))));
    }
  );
}

// Next week's feed: 7 days of the feed of the day of the batches and animals present,
// in 50 kg bags; each bag gets the next number, to write and sign on it.
function handoverSheet(d, farmId) {
  const day = today();
  const plan = handoverPlan(d, farmId, day);
  const feeds = d.rows.items.filter((i) => i.farm_id === farmId && i.type === 'feed').sort((a, b) => a.name.localeCompare(b.name));
  const first = nextBagNumber(d, farmId);
  const line = (p) => `<div class="row"><span class="label">${esc(d.byId.items.get(p.feedId)?.name || '?')}<small>${esc(t('bags.need', { kg: formatNumber(p.kg) }))}</small></span>
    <input class="input bags-n" name="n_${esc(p.feedId)}" inputmode="numeric" value="${p.bags}" aria-label="${esc(t('bags.count'))}"></div>`;
  const sh = openSheet(
    `<h3>${esc(t('bags.handover'))}</h3>
     <p class="hint" style="margin-top:-8px">${esc(t('bags.handoverExplain', { kg: BAG_KG }))}</p>
     <form novalidate>
       <label class="field"><span>${esc(t('col.handover_date'))}</span><input class="input" type="date" name="date" max="${esc(day)}" value="${esc(day)}"></label>
       <label class="field"><span>${esc(t('col.handed_over_by'))}</span><input class="input" name="by" maxlength="80" value="${esc(currentUser()?.name || '')}"></label>
       ${plan.length ? `<div class="card rows handover">${plan.map(line).join('')}</div>` : `<p class="hint">${esc(t('bags.noPlan'))}</p>`}
       <div class="card rows handover" style="margin-top:10px"><div class="row">
         <select class="input" name="other_feed" aria-label="${esc(t('bags.otherFeed'))}"><option value="">${esc(t('bags.otherFeed'))}</option>${feeds.map((f) => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('')}</select>
         <input class="input bags-n" name="other_n" inputmode="numeric" value="" placeholder="0" aria-label="${esc(t('bags.count'))}"></div></div>
       <p class="hint" data-numbers style="margin:10px 4px"></p>
       <p class="form-error hidden" role="alert"></p>
       <button class="btn primary block" type="submit">${esc(t('bags.save'))}</button>
     </form>`
  );
  const form = $('form', sh);
  const wanted = () => {
    const f = Object.fromEntries(new FormData(form));
    const list = plan.map((p) => [p.feedId, parseInt(f[`n_${p.feedId}`], 10) || 0]);
    if (f.other_feed) list.push([f.other_feed, parseInt(f.other_n, 10) || 0]);
    return { f, list: list.filter(([, n]) => n > 0 && n <= 200) };
  };
  const numbers = () => {
    const total = wanted().list.reduce((s, [, n]) => s + n, 0);
    $('[data-numbers]', sh).textContent = total ? t('bags.numbers', { from: first, to: first + total - 1 }) : '';
  };
  form.oninput = numbers;
  numbers();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const { f, list } = wanted();
    const err = $('.form-error', form);
    if (!list.length) {
      err.textContent = t('bags.nothing');
      return err.classList.remove('hidden');
    }
    let n = nextBagNumber(d, farmId);
    const from = n;
    for (const [feedId, count] of list)
      for (let i = 0; i < count; i++)
        await mutate('feed_bags', uuid(), { farm_id: farmId, handover_date: f.date || day, bag_number: n++, feed_id: feedId, weight_kg: BAG_KG, handed_over_by: (f.by || '').trim() || null });
    closeSheet();
    toast(t('bags.saved', { from, to: n - 1 }));
  };
}

// Counting the stock: one product at a time (feed and ingredients first).
function countChooser(d, farmId) {
  const order = ['feed', 'feed_ingredient', 'fuel', 'vet_product', 'seed', 'input', 'harvest', 'animal_product', 'other'];
  const moved = new Set(d.rows.stock_movements.map((m) => m.item_id));
  const items = d.rows.items
    .filter((i) => i.farm_id === farmId && i.type !== 'animal' && (moved.has(i.id) || ['feed', 'feed_ingredient'].includes(i.type)))
    .sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || a.name.localeCompare(b.name));
  pickSheet(t('control.count'), items.map((i) => [i.id, i.name]), null, (id) => movementSheet(d, farmId, 'count', id));
}

function weighChooser(d, farmId) {
  const list = [
    ...d.rows.batches.filter((b) => b.farm_id === farmId && isActiveBatch(b)).map((b) => [`batches:${b.id}`, b.code]),
    ...d.rows.animals.filter((a) => a.farm_id === farmId && isPresent(d, a)).map((a) => [`animals:${a.id}`, a.tag]),
  ];
  pickSheet(t('control.add'), list, null, (v) => {
    const [target, id] = v.split(':');
    controlSheet(d, target, d.byId[target].get(id));
  });
}
