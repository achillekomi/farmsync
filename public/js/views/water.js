// Water and fuel: the fuel bought and left, each pumping (hours, tanks filled, litres of
// fuel used), the water pumped, and for the owner the pumpings that used more fuel than
// usual or came after an unusual gap. With a solar pump or the mains there is no fuel:
// only the pumping is written. Reached from "Today".
import { $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { pickSheet } from '../ui/sheet.js';
import { t } from '../i18n.js';
import { today, formatNumber, formatDate, formatMoney } from '../format.js';
import { roleOn } from '../auth.js';
import { can } from '../../shared/tables.js';
import { fuelStock, pumpings, daysSincePumping } from '../../shared/fieldwork.js';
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
            pickSheet(t('money.record'), [['pump', t('water.pumping')], ['buy', t('water.buyFuel')]], null, (k) => {
              if (k === 'pump') return startPumping(d);
              if (fuelFarms.length === 1) return fuelSheet(d, fuelFarms[0]);
              pickSheet(t('herd.whichFarm'), fuelFarms.map((f) => [f.id, f.name]), null, (id) => fuelSheet(d, d.farmMap.get(id)));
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
      return `${farms.length > 1 ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
        <div class="stat">
          ${fuel.usesFuel ? `<div class="card"><b data-fuel class="${fuel.low ? 'neg' : ''}">${esc(t('water.litres', { n: formatNumber(fuel.left) }))}</b><small>${esc(t('water.fuelInStore'))}</small></div>` : ''}
          <div class="card"><b class="small">${esc(since === null ? '—' : since === 0 ? t('water.today') : t('water.daysAgo', { n: since }))}</b><small>${esc(t('water.lastPumping'))}</small></div></div>
        ${fuel.low ? `<div class="callout bad">${esc(t('water.fuelLow', { n: formatNumber(farm.fuel_alert_threshold_l) }))}</div>` : ''}
        ${alerts.length ? `<div class="group-title">${esc(t('water.toCheck'))}</div><div class="card rows">${alerts.map((p) => `<button class="row" data-f="${esc(p.row.id)}"><span class="label">${esc(formatDate(p.row.date))}<small class="late">${esc([p.fuelAlert ? t('water.moreFuel', { n: formatNumber(p.perTank), usual: formatNumber(p.usualPerTank) }) : '', p.gapAlert ? t('water.longGap', { n: p.gap }) : ''].filter(Boolean).join(' · '))}</small></span>${icon('chev')}</button>`).join('')}</div>` : ''}
        <div class="group-title">${esc(t('water.pumpings'))}</div>
        ${list.length ? `<div class="card rows">${list.slice(0, 30).map((p) => pumpingRow(d, farm, p)).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('water.noPumping'))}</p>`}
        ${fuel.usesFuel ? `<div class="group-title">${esc(t('water.purchases'))}</div>
          ${buys.length ? `<div class="card rows">${buys.slice(0, 20).map((b) => `<button class="row" data-f="${esc(b.id)}"><span class="label">${esc(formatDate(b.date))}<small>${esc(formatMoney(b.purchase_cost))}${fuel.pricePerLitre && owner ? ` · ${esc(t('water.perLitre', { n: formatMoney(Math.round(b.purchase_cost / b.litres)) }))}` : ''}</small></span><span class="value">${esc(t('water.litres', { n: formatNumber(b.litres) }))}</span>${d.pending.has(b.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`).join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('water.noPurchase'))}</p>`}` : ''}`;
    })
    .join('');
  content.onclick = null;
  $$('[data-f]', content).forEach((b) => (b.onclick = () => fuelDetail(d, d.byId.fuel_log.get(b.dataset.f))));
}

function pumpingRow(d, farm, p) {
  const bits = [t('water.tanks', { n: p.row.tanks_filled })];
  if (p.water) bits.push(t('water.litres', { n: formatNumber(p.water) }));
  if (p.row.pumping_hours) bits.push(t('water.hours', { n: formatNumber(p.row.pumping_hours) }));
  const alert = isOwner(farm.id) && (p.fuelAlert || p.gapAlert);
  return `<button class="row" data-f="${esc(p.row.id)}"><span class="label">${esc(formatDate(p.row.date))}${alert ? ` ${icon('alert')}` : ''}<small>${esc(bits.join(' · '))}</small></span>
    ${p.row.litres ? `<span class="value">${esc(t('water.fuelUsed', { n: formatNumber(p.row.litres) }))}</span>` : ''}${d.pending.has(p.row.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</button>`;
}

function fuelDetail(d, r) {
  if (!r) return;
  const farm = d.farmMap.get(r.farm_id);
  const extra = [];
  if (r.operation === 'pumping') {
    const p = pumpings(d, farm).find((x) => x.row.id === r.id);
    if (p?.water) extra.push([t('water.waterPumped'), t('water.litres', { n: formatNumber(p.water) })]);
    if (p?.perTank != null) extra.push([t('water.perTank'), t('water.litres', { n: formatNumber(p.perTank) })]);
    if (p?.perHour != null) extra.push([t('water.perHour'), t('water.litres', { n: formatNumber(p.perHour) })]);
    if (p?.gap != null) extra.push([t('water.sincePrevious'), t('water.daysAgo', { n: p.gap })]);
    if (isOwner(r.farm_id) && p?.cost != null) extra.push([t('water.fuelCost'), formatMoney(p.cost)]);
  }
  recordDetail(d, 'fuel_log', r, {
    title: `${t(r.operation === 'fuel_purchase' ? 'water.buyFuel' : 'water.pumping')}, ${formatDate(r.date)}`,
    hide: ['operation'],
    labels: r.operation === 'pumping' ? { litres: t('water.fuelUsedLabel') } : {},
    extra,
  });
}

// ---------- forms ----------

export function pumpingSheet(d, farm) {
  const fuel = usesFuel(farm);
  newRecord(d, {
    table: 'fuel_log',
    farmId: farm.id,
    title: t('water.pumping'),
    fields: [
      ['date', { value: today() }],
      ['tanks_filled', { required: true, label: t('water.tanksFilled'), hint: farm.tank_count ? t('water.tanksHint', { n: farm.tank_count }) : '' }],
      ['pumping_hours', { label: t('water.hoursLabel') }],
      ...(fuel ? [['litres', { label: t('water.fuelUsedLabel'), hint: t('water.fuelUsedHint') }]] : []),
      ['note'],
    ],
    fixed: { operation: 'pumping' },
    saved: t('water.pumpingSaved'),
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
