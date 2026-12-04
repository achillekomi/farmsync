// Water and fuel: the fuel bought and left, each pumping (hours, tanks filled or plot
// watered, litres of fuel used), the water pumped, the other uses of the generator and
// the counts of the can. For the owner: the pumpings that used more fuel than usual or
// came after an unusual gap, and the fuel control (hours x litres per hour against the
// fuel declared and bought, the hour meter, the cost of a m³ of water and of each plot).
// With a solar pump or the mains there is no fuel: only the pumping is written.
// Reached from "Today".
import { $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { pickSheet } from '../ui/sheet.js';
import { t } from '../i18n.js';
import { today, formatNumber, formatDate, formatMoney } from '../format.js';
import { roleOn } from '../auth.js';
import { can } from '../../shared/tables.js';
import { fuelStock, pumpings, daysSincePumping, fuelControl, runHours, lastMeter } from '../../shared/fieldwork.js';
import { OUTSIDE_CASH } from '../../shared/money.js';
import { newRecord } from '../ui/record.js';
import { recordDetail } from './detail.js';
import { ui } from './animals.js';

const isOwner = (farmId) => can('owner_expenses', roleOn(farmId), 'read');
const usesFuel = (farm) => !farm.pump_type || farm.pump_type === 'generator';
const shownFarms = (d) => (ui.farm && d.farms.some((f) => f.id === ui.farm) ? d.farms.filter((f) => f.id === ui.farm) : d.farms);

export function startPumping(d) {
  const list = d.farms.filter((f) => can('fuel_log', roleOn(f.id), 'create'));
  const chosen = list.find((f) => f.id === ui.farm) || (list.length === 1 && list[0]);
  if (chosen) return pumpingSheet(d, chosen);
  pickSheet(t('herd.whichFarm'), list.map((f) => [f.id, f.name]), null, (id) => pumpingSheet(d, d.farmMap.get(id)));
}

// The line "Water and fuel" shows on Today: days since the last pumping, fuel left.
export function waterSummary(d, farm, day) {
  const since = daysSincePumping(d, farm, day);
  const fuel = fuelStock(d, farm);
  const bits = [since === null ? t('water.neverPumped') : since === 0 ? t('water.pumpedToday') : t('water.pumpedAgo', { n: since })];
  if (fuel.usesFuel && (fuel.bought || fuel.low)) bits.push(t('water.fuelLeft', { n: formatNumber(fuel.left) }));
  return { text: bits.join(' · '), low: fuel.low };
}

export function waterView(d, content) {
  const farms = shownFarms(d).filter((f) => can('fuel_log', roleOn(f.id), 'read'));
  const canAdd = farms.some((f) => can('fuel_log', roleOn(f.id), 'create'));
  setChrome({
    title: t('water.title'),
    back: true,
    fab: canAdd
      ? {
          label: t('money.record'),
          onClick: () => {
            const fuelFarms = farms.filter((f) => usesFuel(f) && can('fuel_log', roleOn(f.id), 'create'));
            if (!fuelFarms.length) return startPumping(d);
            const pickFarm = (open) => (fuelFarms.length === 1 ? open(fuelFarms[0]) : pickSheet(t('herd.whichFarm'), fuelFarms.map((f) => [f.id, f.name]), null, (id) => open(d.farmMap.get(id))));
            pickSheet(t('money.record'), [['pump', t('water.pumping')], ['other', t('water.otherUse')], ['buy', t('water.buyFuel')], ['count', t('water.count')]], null, (k) => {
              if (k === 'pump') return startPumping(d);
              pickFarm((farm) => (k === 'buy' ? fuelSheet(d, farm) : k === 'count' ? countSheet(d, farm) : runSheet(d, farm, 'other_use')));
            });
          },
        }
      : null,
  });
  const day = today();
  content.innerHTML = farms
    .map((farm) => {
      const owner = isOwner(farm.id);
      const fuel = fuelStock(d, farm);
      const list = pumpings(d, farm).reverse();
      const buys = d.rows.fuel_log.filter((f) => f.farm_id === farm.id && f.operation === 'fuel_purchase').sort((a, b) => b.date.localeCompare(a.date));
      const since = daysSincePumping(d, farm, day);
      const alerts = owner ? list.filter((p) => p.fuelAlert || p.gapAlert).slice(0, 5) : [];
      const others = d.rows.fuel_log.filter((f) => f.farm_id === farm.id && f.operation === 'other_use').sort((a, b) => b.date.localeCompare(a.date));
      const counts = d.rows.fuel_log.filter((f) => f.farm_id === farm.id && f.operation === 'fuel_count').sort((a, b) => b.date.localeCompare(a.date));
      return `${farms.length > 1 ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
        <div class="stat">
          ${fuel.usesFuel ? `<div class="card"><b data-fuel class="${fuel.low ? 'neg' : ''}">${esc(t('water.litres', { n: formatNumber(fuel.left) }))}</b><small>${esc(t('water.fuelInStore'))}</small></div>` : ''}
          <div class="card"><b class="small">${esc(since === null ? '—' : since === 0 ? t('water.today') : t('water.daysAgo', { n: since }))}</b><small>${esc(t('water.lastPumping'))}</small></div></div>
        ${fuel.low ? `<div class="callout bad">${esc(t('water.fuelLow', { n: formatNumber(farm.fuel_alert_threshold_l) }))}</div>` : ''}
        ${owner && fuel.usesFuel ? controlHtml(d, farm, day) : ''}
        ${alerts.length ? `<div class="group-title">${esc(t('water.toCheck'))}</div><div class="card rows">${alerts.map((p) => `<button class="row" data-f="${esc(p.row.id)}"><span class="label">${esc(formatDate(p.row.date))}<small class="late">${esc([p.fuelAlert ? t('water.moreFuel', { n: formatNumber(p.perTank), usual: formatNumber(p.usualPerTank) }) : '', p.gapAlert ? t('water.longGap', { n: p.gap }) : ''].filter(Boolean).join(' · '))}</small></span>${icon('chev')}</button>`).join('')}</div>` : ''}
        <div class="group-title">${esc(t('water.pumpings'))}</div>
        ${list.length ? `<div class="card rows">${list.slice(0, 30).map((p) => pumpingRow(d, farm, p)).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('water.noPumping'))}</p>`}
        ${others.length ? `<div class="group-title">${esc(t('water.otherUses'))}</div><div class="card rows">${others.slice(0, 10).map((r) => runRow(d, r)).join('')}</div>` : ''}
        ${counts.length ? `<div class="group-title">${esc(t('water.counts'))}</div><div class="card rows">${counts.slice(0, 10).map((r) => `<button class="row" data-f="${esc(r.id)}"><span class="label">${esc(formatDate(r.date))}</span><span class="value">${esc(t('water.litres', { n: formatNumber(r.litres) }))}</span>${d.pending.has(r.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`).join('')}</div>` : ''}
        ${fuel.usesFuel ? `<div class="group-title">${esc(t('water.purchases'))}</div>
          ${buys.length ? `<div class="card rows">${buys.slice(0, 20).map((b) => `<button class="row" data-f="${esc(b.id)}"><span class="label">${esc(formatDate(b.date))}<small>${esc(formatMoney(b.purchase_cost))}${fuel.pricePerLitre && owner ? ` · ${esc(t('water.perLitre', { n: formatMoney(Math.round(b.purchase_cost / b.litres)) }))}` : ''}</small></span><span class="value">${esc(t('water.litres', { n: formatNumber(b.litres) }))}</span>${d.pending.has(b.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('water.noPurchase'))}</p>`}` : ''}`;
    })
    .join('');
  content.onclick = null;
  $$('[data-f]', content).forEach((b) => (b.onclick = () => fuelDetail(d, d.byId.fuel_log.get(b.dataset.f))));
}

function pumpingRow(d, farm, p) {
  const bits = [];
  if (p.row.tanks_filled) bits.push(t('water.tanks', { n: p.row.tanks_filled }));
  if (p.row.plot_id) bits.push(d.byId.plots?.get(p.row.plot_id)?.name || '?');
  if (p.water) bits.push(t('water.litres', { n: formatNumber(p.water) }));
  if (p.hours) bits.push(t('water.hours', { n: formatNumber(p.hours) }));
  const alert = isOwner(farm.id) && (p.fuelAlert || p.gapAlert);
  return `<button class="row" data-f="${esc(p.row.id)}"><span class="label">${esc(formatDate(p.row.date))}${alert ? ` ${icon('alert')}` : ''}<small>${esc(bits.join(' · '))}</small></span>
    ${p.row.litres ? `<span class="value">${esc(t('water.fuelUsed', { n: formatNumber(p.row.litres) }))}</span>` : ''}${d.pending.has(p.row.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`;
}

// Another use of the generator (lights, a tool…): its hours count in the fuel control.
function runRow(d, r) {
  const h = runHours(r);
  return `<button class="row" data-f="${esc(r.id)}"><span class="label">${esc(formatDate(r.date))}<small>${esc([h != null ? t('water.hours', { n: formatNumber(h) }) : '', r.note || ''].filter(Boolean).join(' · '))}</small></span>
    ${r.litres ? `<span class="value">${esc(t('water.fuelUsed', { n: formatNumber(r.litres) }))}</span>` : ''}${d.pending.has(r.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`;
}

// The owner's fuel control: what the can should hold, the runs and counts to check,
// and what the water costs. Needs the generator's litres per hour (farm settings).
function controlHtml(d, farm, day) {
  const fc = fuelControl(d, farm, day);
  if (!fc.lph) return `<a class="callout" style="display:block" href="#/settings/${esc(farm.id)}">${esc(t('water.setLph'))}</a>`;
  const c = fc.current;
  const checks = [
    ...fc.over.slice(-5).reverse().map((r) => [r.row, t('water.runOver', { n: formatNumber(r.declared), expected: formatNumber(r.expected), pct: r.gapPct })]),
    ...fc.meterGaps.slice(-5).reverse().map((g) => [g.row, t(g.kind === 'back' ? 'water.meterBack' : 'water.meterGap', { n: formatNumber(g.hours) })]),
    ...fc.periods.filter((p) => p.alert).slice(-5).reverse().map((p) => [p.to, t('water.countOver', { from: formatDate(p.from.date), used: formatNumber(p.used), expected: formatNumber(p.expected), pct: p.gapPct })]),
  ];
  const remain = Math.max(0, c.shouldRemain);
  return `<div class="group-title">${esc(t('water.control'))}</div>
    <div class="card rows">
      <div class="row"><span class="label">${esc(t('water.shouldRemain'))}<small>${esc(c.countDate ? t('water.sinceCount', { date: formatDate(c.countDate), n: formatNumber(c.base) }) : t('water.sinceStart'))}</small></span><span class="value"><b data-should>${esc(t('water.litres', { n: formatNumber(remain) }))}</b></span></div>
      <div class="row"><span class="label">${esc(t('water.runHours'))}${c.missing ? `<small class="late">${esc(t('water.missingHours', { n: c.missing }))}</small>` : ''}</span><span class="value">${esc(t('water.hours', { n: formatNumber(c.hours) }))}</span></div>
      <div class="row"><span class="label">${esc(t('water.expected'))}<small>${esc(t('water.lphIs', { n: formatNumber(fc.lph) }))}</small></span><span class="value">${esc(t('water.litres', { n: formatNumber(c.expected) }))}</span></div>
      <div class="row"><span class="label">${esc(t('water.bought'))}</span><span class="value">${esc(t('water.litres', { n: formatNumber(c.bought) }))}</span></div>
    </div>
    <p class="hint" style="margin:6px 4px 0">${esc(t('water.countHint', { pct: Math.round(fc.ratio * 100) }))}</p>
    ${checks.length ? `<div class="group-title">${esc(t('water.toCheck'))}</div><div class="card rows" data-checks>${checks.map(([r, text]) => `<button class="row" data-f="${esc(r.id)}"><span class="label">${esc(formatDate(r.date))}<small class="late">${esc(text)}</small></span>${icon('chev')}</button>`).join('')}</div>` : ''}
    ${fc.month.cost !== null && fc.month.litres ? `<div class="group-title">${esc(t('water.cost30'))}</div><div class="card rows">
      <div class="row"><span class="label">${esc(t('water.fuelCost'))}<small>${esc(t('water.litres', { n: formatNumber(fc.month.litres) }))}</small></span><span class="value">${esc(formatMoney(fc.month.cost))}</span></div>
      ${fc.month.costPerM3 !== null ? `<div class="row"><span class="label">${esc(t('water.perM3'))}<small>${esc(t('water.m3', { n: formatNumber(fc.month.m3) }))}</small></span><span class="value">${esc(formatMoney(fc.month.costPerM3))}</span></div>` : ''}
      ${fc.month.plots.map((p) => `<div class="row"><span class="label">${esc(d.byId.plots?.get(p.plotId)?.name || '?')}<small>${esc([t('water.hours', { n: formatNumber(p.hours) }), p.water ? t('water.m3', { n: formatNumber(Math.round(p.water / 100) / 10) }) : ''].filter(Boolean).join(' · '))}</small></span><span class="value">${esc(formatMoney(p.cost))}</span></div>`).join('')}
    </div>` : ''}`;
}

const TITLES = { fuel_purchase: 'water.buyFuel', pumping: 'water.pumping', other_use: 'water.otherUse', fuel_count: 'water.count' };

function fuelDetail(d, r) {
  if (!r) return;
  const farm = d.farmMap.get(r.farm_id);
  const owner = isOwner(r.farm_id);
  const extra = [];
  const run = r.operation === 'pumping' || r.operation === 'other_use';
  const h = run ? runHours(r) : null;
  if (h != null && r.pumping_hours == null) extra.push([t('water.runHours'), t('water.hours', { n: formatNumber(h) })]);
  if (run && owner && farm.generator_l_per_hour > 0 && h != null) extra.push([t('water.expected'), t('water.litres', { n: formatNumber(Math.round(h * farm.generator_l_per_hour * 10) / 10) })]);
  if (r.operation === 'pumping') {
    const p = pumpings(d, farm).find((x) => x.row.id === r.id);
    if (p?.water) extra.push([t('water.waterPumped'), t('water.litres', { n: formatNumber(p.water) })]);
    if (p?.perTank != null) extra.push([t('water.perTank'), t('water.litres', { n: formatNumber(p.perTank) })]);
    if (p?.perHour != null) extra.push([t('water.perHour'), t('water.litres', { n: formatNumber(p.perHour) })]);
    if (p?.gap != null) extra.push([t('water.sincePrevious'), t('water.daysAgo', { n: p.gap })]);
    if (owner && p?.cost != null) extra.push([t('water.fuelCost'), formatMoney(p.cost)]);
  }
  recordDetail(d, 'fuel_log', r, {
    title: `${t(TITLES[r.operation] || 'water.pumping')}, ${formatDate(r.date)}`,
    hide: ['operation'],
    labels: run ? { litres: t('water.fuelUsedLabel') } : r.operation === 'fuel_count' ? { litres: t('water.countLabel') } : {},
    extra,
  });
}

// ---------- forms ----------

export const pumpingSheet = (d, farm) => runSheet(d, farm, 'pumping');

// A run of the generator: a pumping (tanks filled or plot watered) or another use. Its
// hours come from the hour meter when the generator has one, else the start and end times.
export function runSheet(d, farm, operation) {
  const fuel = usesFuel(farm);
  const pumping = operation === 'pumping';
  const meter = !!farm.hour_meter;
  const fields = [['date', { value: today() }]];
  if (pumping)
    fields.push(
      ['tanks_filled', { label: t('water.tanksFilled'), hint: farm.tank_count ? t('water.tanksHint', { n: farm.tank_count }) : '' }],
      ['plot_id', { label: t('water.plotWatered'), hint: t('water.plotHint'), filter: (p) => !p.kind || p.kind === 'field' || p.kind === 'garden_beds' }]
    );
  if (meter) fields.push(['meter_start', { label: t('water.meterStart'), value: lastMeter(d, farm), required: !pumping }], ['meter_end', { label: t('water.meterEnd'), required: !pumping }]);
  else fields.push(['start_time', { type: 'time', label: t('water.startTime'), required: !pumping }], ['end_time', { type: 'time', label: t('water.endTime'), required: !pumping }]);
  if (fuel) fields.push(['litres', { label: t('water.fuelUsedLabel'), hint: t('water.fuelUsedHint') }]);
  fields.push(['note', pumping ? {} : { label: t('water.otherWhat') }]);
  newRecord(d, {
    table: 'fuel_log',
    farmId: farm.id,
    title: t(pumping ? 'water.pumping' : 'water.otherUse'),
    intro: pumping ? '' : `<p class="hint" style="margin-top:-8px">${esc(t('water.otherIntro'))}</p>`,
    fields,
    fixed: { operation },
    prepare: (f, row) => {
      const h = runHours(row);
      if (h != null) row.pumping_hours = h;
    },
    saved: t(pumping ? 'water.pumpingSaved' : 'water.otherSaved'),
  });
}

// The litres measured in the can: the fuel control compares what was really used
// between two counts with what the generator should have used.
export function countSheet(d, farm) {
  newRecord(d, {
    table: 'fuel_log',
    farmId: farm.id,
    title: t('water.count'),
    intro: `<p class="hint" style="margin-top:-8px">${esc(t('water.countIntro'))}</p>`,
    fields: [['date', { value: today() }], ['litres', { required: true, label: t('water.countLabel') }], ['note']],
    fixed: { operation: 'fuel_count' },
    saved: t('water.countSaved'),
  });
}

export function fuelSheet(d, farm) {
  const cash = d.rows.money_accounts.filter((a) => a.farm_id === farm.id && a.kind === 'cash')[0]?.id || null;
  const owner = isOwner(farm.id);
  newRecord(d, {
    table: 'fuel_log',
    farmId: farm.id,
    title: t('water.buyFuel'),
    fields: [
      ['date', { value: today() }],
      ['litres', { required: true, label: t('water.litresBought') }],
      ['purchase_cost', { required: true }],
      ['account_id', { required: true, value: cash, filter: (a) => (owner ? true : !OUTSIDE_CASH.includes(a.kind) || a.kind === 'supplier_debt') }],
      ['note'],
    ],
    fixed: { operation: 'fuel_purchase' },
    saved: t('water.fuelSaved'),
  });
}
