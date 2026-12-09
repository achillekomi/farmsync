// The "Today" tab: the feed to give to each batch and animal (with the bag number and
// the two photos), care due and births to register. The first screen of the manager.
import { $, $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { t } from '../i18n.js';
import { today, formatNumber, formatDate, formatDay } from '../format.js';
import { roleOn, isAdmin } from '../auth.js';
import { can } from '../../shared/tables.js';
import { careDue, birthsToRegister, isActiveBatch, isPresent, addDays, growthCheck } from '../../shared/livestock.js';
import { feedingToday, openBags, bagState, feedControl, feedGroups, shareFeed, countsDue } from '../../shared/stock.js';
import { newRecord } from '../ui/record.js';
import { fieldHtml } from '../ui/fields.js';
import { mutate, uuid } from '../sync.js';
import { addPhotos } from '../ui/photos.js';
import { ui } from './animals.js';
import { controlFarms, movementSheet } from './stock.js';
import { eggSheet, eventSheet } from './herd.js';
import { rainSheet, harvestSheet } from './crops.js';
import { pumpingSheet, waterSummary } from './water.js';
import { attendanceSheet } from './staff.js';
import { attendanceOn } from '../../shared/fieldwork.js';
import { taskStatus } from '../../shared/worktasks.js';
import { machineSummary } from '../../shared/machines.js';
import { spoilAlerts } from '../../shared/stores.js';
import { alertsOf } from '../../shared/report.js';
import { boardFarms } from './board.js';
import { weatherAlerts, weatherText, hasPosition } from '../../shared/weather.js';
import { fmtNumber, fmtDate } from '../../shared/report.js';
import { cropAdviceCard, cropAdviceText } from '../../shared/crop-advice.js';

// The weather at the farm: the alerts of today and tomorrow (heavy rain, strong wind,
// heat), tomorrow's forecast highlighted, then the days after it (7 days in all); for
// the owner, a link to set the farm's position when it has none.
const WEEK_DAYS = 7;
const shortDay = (date) => {
  const s = formatDay(date); // "mar. 9 déc." in the person's language
  return s.split(' ').slice(0, 2).join(' ');
};
function weatherHtml(d, farm, day) {
  if (!hasPosition(farm)) {
    return can('farms', roleOn(farm.id), 'update')
      ? `<a class="card row" href="#/settings/${esc(farm.id)}" style="margin:8px 0 4px">${icon('cloud')}<span class="label">${esc(t('weather.title'))}<small>${esc(t('weather.setPosition'))}</small></span>${icon('chev')}</a>`
      : '';
  }
  const alerts = weatherAlerts(d, farm, day);
  const alertsHtml = alerts.length
    ? `<div class="callout bad" style="margin:8px 0 4px">${alerts.map((a) => `<div>${icon('alert')} ${esc(weatherText(a, t, fmtNumber, fmtDate))}</div>`).join('')}</div>`
    : '';
  const tomorrow = addDays(day, 1);
  const last = addDays(day, WEEK_DAYS);
  const days = (d.rows.weather_forecasts || []).filter((r) => r.farm_id === farm.id && r.date >= tomorrow && r.date <= last).sort((a, b) => a.date.localeCompare(b.date));
  const f = days.find((r) => r.date === tomorrow);
  if (!f && !alertsHtml) return '';
  const rainOf = (r) => (r.rain_mm != null ? (r.rain_mm >= 1 ? t('weather.rainMm', { n: fmtNumber(Math.round(r.rain_mm)) }) : t('weather.dry')) : null);
  const parts = f
    ? [
        f.temp_min_c != null && f.temp_max_c != null && t('weather.temps', { min: fmtNumber(Math.round(f.temp_min_c)), max: fmtNumber(Math.round(f.temp_max_c)) }),
        rainOf(f) && (f.rain_mm >= 1 && f.rain_chance != null ? `${rainOf(f)} (${Math.round(f.rain_chance * 100)} %)` : rainOf(f)),
        f.wind_kmh != null && t('weather.windKmh', { n: fmtNumber(Math.round(f.wind_kmh)) }),
      ].filter(Boolean)
    : [];
  const later = days.filter((r) => r.date > tomorrow);
  const strip = later.length
    ? `<div class="week-strip" data-week>${later
        .map(
          (r) => `<div class="wday${r.rain_mm >= 10 ? ' wet' : ''}"><span>${esc(shortDay(r.date))}</span><b>${r.temp_max_c != null ? `${esc(fmtNumber(Math.round(r.temp_max_c)))}°` : '–'}</b><small>${r.rain_mm != null && r.rain_mm >= 1 ? `${esc(fmtNumber(Math.round(r.rain_mm)))} mm` : '–'}</small></div>`
        )
        .join('')}</div>`
    : '';
  const card = f
    ? `<div class="card weather-card" style="margin:8px 0 4px">
        <div class="row tomorrow">${icon('cloud')}<span class="label"><b>${esc(t('weather.tomorrowTitle'))} · ${esc(fmtDate(tomorrow).slice(0, 5))}</b><small>${esc(parts.join(' · '))}</small></span></div>
        ${strip ? `<div class="group-title" style="margin:2px 14px 0">${esc(t('weather.nextDays'))}</div>${strip}` : ''}
      </div>`
    : '';
  return `<div data-weather>${alertsHtml}${card}</div>`;
}

// Advice for the crops from tomorrow's weather (watering, spraying, heat, dry spell,
// sowing), for whoever sees the crops of the farm.
function cropAdviceHtml(d, farm, day) {
  if (!can('crop_cycles', roleOn(farm.id), 'read')) return '';
  const card = cropAdviceCard(d, farm, day);
  if (!card) return '';
  const lines = card.state === 'advice' ? card.advice.map((a) => cropAdviceText(a, t, fmtNumber, fmtDate)) : [t(`cropAdvice.${card.state}`)];
  return `<div class="card" data-crop-advice style="margin:8px 0 4px;padding:12px 14px"><b style="font-weight:650">${icon('basket')} ${esc(t('cropAdvice.title'))}</b>${lines
    .map((l) => `<p style="margin:6px 0 0"${card.state === 'advice' ? '' : ' class="hint"'}>${esc(l)}</p>`)
    .join('')}</div>`;
}

// Laying batches whose eggs are not recorded yet today: active batches with a
// collection in the two weeks before.
const LAYING_WINDOW_DAYS = 14;
function layingToday(d, farmId, day) {
  const from = addDays(day, -LAYING_WINDOW_DAYS);
  const cols = d.rows.egg_collections.filter((e) => e.farm_id === farmId && e.date >= from && e.date <= day);
  const done = new Set(cols.filter((e) => e.date === day).map((e) => e.batch_id));
  const laying = new Set(cols.filter((e) => e.date < day).map((e) => e.batch_id));
  return d.rows.batches.filter((b) => b.farm_id === farmId && isActiveBatch(b) && laying.has(b.id) && !done.has(b.id)).sort((a, b) => a.code.localeCompare(b.code));
}

const shownFarms = (d) => (ui.farm && d.farms.some((f) => f.id === ui.farm) ? d.farms.filter((f) => f.id === ui.farm) : d.farms);
const nameOf = (target, row) => (target === 'batches' ? row.code : row.tag);
const hrefOf = (target, row) => `#/${target === 'batches' ? 'batch' : 'animal'}/${row.id}`;

// Day labourers' tasks under way and waiting for the owner.
function tasksLine(d, farmId) {
  const st = d.rows.work_tasks.filter((x) => x.farm_id === farmId && !x.review).map((x) => taskStatus(d, x));
  return t('today.tasksLine', { open: st.filter((s) => s === 'in_progress').length, review: st.filter((s) => s === 'to_review').length });
}

// Machines: how many, and those broken, lost or due for a service.
function machinesLine(d, farmId, day) {
  const s = machineSummary(d, farmId, day);
  if (!s.total) return { text: t('today.machinesNone'), late: false };
  const bits = [s.broken && t('today.machinesBroken', { n: s.broken }), s.missing && t('today.machinesMissing', { n: s.missing }), s.service && t('today.machinesService', { n: s.service })].filter(Boolean);
  return { text: bits.length ? bits.join(' · ') : t('today.machinesOk', { n: s.total }), late: bits.length > 0 };
}

// Rain, pumping, the roll call and harvests: one tap from Today, with a line each for
// the crops, the water and fuel, and the staff.
function farmWorkHtml(d, farm, day) {
  const role = roleOn(farm.id);
  const crops = farm.module_crops !== 0;
  const tiles = [
    crops && can('rainfall', role, 'create') && ['rain', 'crops.rain', 'cloud'],
    can('fuel_log', role, 'create') && ['pump', 'water.pumping', 'drop'],
    can('attendance', role, 'create') && d.rows.workers.some((w) => w.farm_id === farm.id) && ['roll', 'staff.rollCall', 'people'],
    can('work_tasks', role, 'create') && ['tasks', 'tasks.title', 'list'],
    crops && can('harvests', role, 'create') && d.rows.crop_cycles.some((c) => c.farm_id === farm.id && c.status === 'in_progress') && ['harvest', 'crops.harvest', 'basket'],
  ].filter(Boolean);
  const cycles = d.rows.crop_cycles.filter((c) => c.farm_id === farm.id && c.status === 'in_progress').length;
  const water = waterSummary(d, farm, day);
  const present = attendanceOn(d, farm.id, day).reduce((n, a) => n + a.days, 0);
  const links = [
    crops && can('crop_cycles', role, 'read') && `<a class="row" href="#/crops">${icon('basket')}<span class="label">${esc(t('crops.title'))}<small>${esc(t('today.cyclesOpen', { n: cycles }))}</small></span>${icon('chev')}</a>`,
    can('fuel_log', role, 'read') && `<a class="row" href="#/water">${icon('drop')}<span class="label">${esc(t('water.title'))}<small class="${water.low ? 'late' : ''}">${esc(water.text)}</small></span>${icon('chev')}</a>`,
    can('work_tasks', role, 'read') && `<a class="row" href="#/tasks">${icon('list')}<span class="label">${esc(t('tasks.title'))}<small>${esc(tasksLine(d, farm.id))}</small></span>${icon('chev')}</a>`,
    can('machines', role, 'read') && ((ml) => `<a class="row" href="#/machines">${icon('gear')}<span class="label">${esc(t('machines.title'))}<small class="${ml.late ? 'late' : ''}">${esc(ml.text)}</small></span>${icon('chev')}</a>`)(machinesLine(d, farm.id, day)),
    can('attendance', role, 'read') && `<a class="row" href="#/staff">${icon('people')}<span class="label">${esc(t('staff.title'))}<small>${esc(t('today.daysToday', { n: formatNumber(present) }))}</small></span>${icon('chev')}</a>`,
  ].filter(Boolean);
  if (!links.length) return '';
  return `<div class="group-title">${esc(t('today.farmWork'))}</div>
    ${tiles.length ? `<div class="tiles">${tiles.map(([k, label, ic]) => `<button class="card tile-btn" data-work="${k}:${esc(farm.id)}">${icon(ic)}<span>${esc(t(label))}</span></button>`).join('')}</div>` : ''}
    <div class="card rows">${links.join('')}</div>`;
}

export function todayView(d, content) {
  setChrome({ title: t('today.title'), tab: 'today' });
  if (!d.farms.length) {
    content.innerHTML = `<div class="empty">${icon('farm')}<strong>${esc(isAdmin() ? t('herd.emptyAdminTitle') : t('herd.waitingFarmTitle'))}</strong>${esc(isAdmin() ? t('herd.emptyAdminText') : t('herd.waitingFarmText'))}</div>`;
    return;
  }
  const day = today();
  const farms = shownFarms(d);
  const many = farms.length > 1;
  const sections = farms.map((farm) => {
    const canFeed = can('stock_movements', roleOn(farm.id), 'create');
    const feeding = feedingToday(d, farm.id, day);
    const feedRows = feeding.map((f) => {
      const done = f.given >= f.ration.kg * 0.9;
      const feed = d.byId.items.get(f.ration.feedId)?.name || t('today.noFeedSet');
      return `<div class="row"><a class="label" href="${esc(hrefOf(f.target, f.row))}"><b>${esc(nameOf(f.target, f.row))}</b>
          <small>${esc(feed)} · ${esc(t('stock.kg', { n: formatNumber(f.ration.kg) }))}${f.given ? ` · ${esc(t('today.given', { n: formatNumber(f.given) }))}` : ''}</small></a>
        ${done ? `<span class="status done">${icon('check')}${esc(t('today.done'))}</span>` : canFeed ? `<button class="btn small primary" data-feed="${esc(`${f.target}:${f.row.id}`)}">${esc(t('today.give'))}</button>` : ''}</div>`;
    });
    // Care due and births to register on the batches and animals present.
    const herd = [
      ...d.rows.batches.filter((b) => b.farm_id === farm.id && isActiveBatch(b)).map((b) => ['batches', b]),
      ...d.rows.animals.filter((a) => a.farm_id === farm.id && isPresent(d, a)).map((a) => ['animals', a]),
    ];
    const care = herd.flatMap(([target, row]) => careDue(d, target, row, day).map((c) => ({ ...c, target, row }))).sort((a, b) => a.due.localeCompare(b.due));
    const births = herd.filter(([target]) => target === 'animals').map(([, a]) => [a, birthsToRegister(d, a, day)]).filter(([, b]) => b);
    // Growing batches and animals to weigh (not weighed for 14 days).
    const toWeigh = herd.filter(([target, row]) => growthCheck(d, target, row, day)?.kind === 'weighing_due');
    const todo = [
      ...care.map(
        (c) => `<a class="row" href="${esc(hrefOf(c.target, c.row))}"><span class="label">${esc(c.plan.intervention)}<small>${esc(nameOf(c.target, c.row))}</small></span>
          <span class="status ${c.state === 'overdue' ? 'refused' : 'pending'}">${esc(t(c.state === 'overdue' ? 'herd.overdueOn' : 'herd.dueOn', { date: formatDate(c.due) }))}</span>${icon('chev')}</a>`
      ),
      ...births.map(
        ([a, b]) => `<a class="row" href="${esc(hrefOf('animals', a))}"><span class="label">${esc(t('herd.youngToRegister', { n: b.missing }))}<small>${esc(a.tag)}</small></span>
          ${b.late ? `<span class="status refused">${esc(t('today.late'))}</span>` : ''}${icon('chev')}</a>`
      ),
      ...toWeigh.map(
        ([target, row]) => `<a class="row" href="${esc(hrefOf(target, row))}"><span class="label">${esc(t('enum.weighing'))}<small>${esc(nameOf(target, row))}</small></span>
          <span class="status pending">${esc(t('herd.toWeigh'))}</span>${icon('chev')}</a>`
      ),
    ];
    // The counts that are due (feed and eggs in stock every week, the heads of a batch
    // every month) and the eggs of laying batches not recorded yet today: work the
    // manager does anyway, one tap from Today.
    const role = roleOn(farm.id);
    const counts = countsDue(d, farm.id, day).filter((c) => (c.code === 'count_due' ? can('stock_movements', role, 'create') : can('livestock_events', role, 'create')));
    const eggsToCollect = farm.module_layers && can('egg_collections', role, 'create') ? layingToday(d, farm.id, day) : [];
    todo.push(
      ...eggsToCollect.map(
        (b) => `<button class="row" data-egg-batch="${esc(b.id)}"><span class="label">${esc(t('eggs.add'))}<small>${esc(b.code)}</small></span>
          <span class="status pending">${esc(t('today.toRecord'))}</span>${icon('chev')}</button>`
      ),
      ...counts.map((c) =>
        c.code === 'count_due'
          ? `<button class="row" data-count-item="${esc(`${farm.id}:${c.item.id}`)}"><span class="label">${esc(t('today.countStock', { name: c.item.name }))}<small>${esc(c.last ? t('today.countedOn', { date: formatDate(c.last) }) : t('today.neverCounted'))}</small></span>
          <span class="status pending">${esc(t('today.toCount'))}</span>${icon('chev')}</button>`
          : `<button class="row" data-count-heads="${esc(c.row.id)}"><span class="label">${esc(t('today.countHeads'))}<small>${esc(c.row.code)}${c.last ? ` · ${esc(t('today.countedOn', { date: formatDate(c.last) }))}` : ''}</small></span>
          <span class="status pending">${esc(t('today.toCount'))}</span>${icon('chev')}</button>`
      )
    );
    // Harvests that keep a few days (plantain…): sell or eat the oldest first.
    if (can('stock_movements', roleOn(farm.id), 'read'))
      todo.push(
        ...spoilAlerts(d, farm.id, day).map(
          (a) => `<a class="row" href="#/item/${esc(a.item.id)}" data-spoil><span class="label">${esc(t(`stores.${a.code}`, { name: a.item.name, qty: formatNumber(a.qty), unit: a.unit.kg ? 'kg' : '', date: formatDate(a.until) }))}<small>${esc([a.store?.name, t('stores.sellFirst')].filter(Boolean).join(' · '))}</small></span>
          <span class="status ${a.code === 'spoiled' ? 'refused' : 'pending'}">${esc(t(a.code === 'spoiled' ? 'stores.tagSpoiled' : 'stores.tagSoon'))}</span>${icon('chev')}</a>`
        )
      );
    // The owner's Saturday control is counted in the dashboard card; a card of its own
    // only for who has the control without the dashboard.
    const control = controlFarms(d).some((f) => f.id === farm.id) && !boardFarms(d).some((f) => f.id === farm.id) ? feedControl(d, farm.id, addDays(day, -28), day).length : null;
    return `${many ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
      ${weatherHtml(d, farm, day)}
      ${cropAdviceHtml(d, farm, day)}
      ${control !== null ? `<a class="card row" href="#/control" style="margin:8px 0 4px">${icon('check')}<span class="label"><b style="font-weight:650">${esc(t('control.screen'))}</b><small>${esc(t('control.screenHint'))}</small></span>${control ? `<span class="status refused">${esc(t('control.alerts', { n: control }))}</span>` : ''}${icon('chev')}</a>` : ''}
      ${farm.module_livestock !== 0 ? `<div class="group-title">${esc(t('today.feed'))}</div>
      ${feedRows.length ? `<div class="card rows feed-list">${feedRows.join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('today.noFeed'))}</p>`}` : ''}
      ${farm.module_livestock !== 0 && canFeed && feedGroups(d, farm.id, day).length > 1 ? `<button class="btn block" data-group-feed="${esc(farm.id)}" style="margin-top:8px">${icon('box')} ${esc(t('group.open'))}</button>` : ''}
      ${todo.length ? `<div class="group-title">${esc(t('herd.toDo'))}</div><div class="card rows">${todo.join('')}</div>` : ''}
      ${farmWorkHtml(d, farm, day)}`;
  });
  // The owner's dashboard, with the number of points to check on the farms shown.
  const owned = boardFarms(d).filter((f) => shownFarms(d).some((s) => s.id === f.id));
  const points = owned.reduce((n, f) => n + alertsOf(d, f, day, t).filter((a) => a.level !== 'info').length, 0);
  const board = owned.length
    ? `<a class="card row" href="#/board" data-board style="margin:8px 0 4px">${icon('coins')}<span class="label"><b style="font-weight:650">${esc(t('board.open'))}</b><small>${esc(t(owned.every((f) => f.module_livestock === 0) ? 'board.openHintCrops' : 'board.openHint'))}</small></span>${points ? `<span class="status refused">${esc(t('control.alerts', { n: points }))}</span>` : ''}${icon('chev')}</a>`
    : '';
  content.innerHTML = `<p class="hint" style="margin:4px 4px 0">${esc(formatDate(day))}</p>${board}${sections.join('')}`;
  content.onclick = null;
  $$('[data-work]', content).forEach(
    (b) =>
      (b.onclick = () => {
        const [k, farmId] = b.dataset.work.split(':');
        const farm = d.farmMap.get(farmId);
        if (k === 'rain') rainSheet(d, farmId);
        else if (k === 'pump') pumpingSheet(d, farm);
        else if (k === 'roll') attendanceSheet(d, farmId);
        else if (k === 'tasks') location.hash = '#/tasks';
        else harvestSheet(d, farmId);
      })
  );
  $$('[data-egg-batch]', content).forEach((b) => (b.onclick = () => eggSheet(d, d.byId.batches.get(b.dataset.eggBatch))));
  $$('[data-count-heads]', content).forEach((b) => (b.onclick = () => eventSheet(d, 'batches', d.byId.batches.get(b.dataset.countHeads), 'headcount')));
  $$('[data-count-item]', content).forEach(
    (b) =>
      (b.onclick = () => {
        const [farmId, itemId] = b.dataset.countItem.split(':');
        movementSheet(d, farmId, 'count', itemId);
      })
  );
  $$('[data-group-feed]', content).forEach((b) => (b.onclick = () => groupFeedSheet(d, b.dataset.groupFeed)));
  $$('[data-feed]', content).forEach(
    (b) =>
      (b.onclick = () => {
        const [target, id] = b.dataset.feed.split(':');
        feedSheet(d, target, d.byId[target].get(id));
      })
  );
}

// The numbered bags open on a farm, and the photo pair of a feed exit: the bag (or the
// bucket) on the scale and the feeders. Shared by giving feed to one batch and to several.
function bagSelectHtml(d, bags) {
  return bags.length
    ? `<label class="field"><span>${esc(t('feed.bag'))}</span><select class="input" name="bag_number"><option value="">${esc(t('feed.chooseBag'))}</option>${bags
        .map((b) => `<option value="${b.bag_number}">${esc(t('feed.bagOption', { n: b.bag_number, feed: d.byId.items.get(b.feed_id)?.name || '', left: formatNumber(bagState(d, b).left) }))}</option>`)
        .join('')}</select><small class="hint">${esc(t('feed.bagHint'))}</small></label>`
    : `<div class="callout" style="margin-bottom:14px">${esc(t('feed.noBags'))}</div>`;
}
const photoTile = (kind) =>
  `<label class="tile add photo-slot" data-kind="${kind}">${icon('camera')}<span>${esc(t(`feed.photo.${kind}`))}</span><input type="file" accept="image/*" capture="environment" class="hidden" data-photo="${kind}"></label>`;
const photoPairHtml = (hint) =>
  `<div class="group-title" style="margin-top:0">${esc(t('feed.photos'))}</div><div class="files photo-pair">${photoTile('scale')}${photoTile('feeders')}</div><p class="hint" style="margin:6px 4px 14px">${esc(hint)}</p>`;
function wirePhotoPair(sh, held) {
  const show = () => {
    for (const kind of Object.keys(held)) {
      const slot = $(`[data-kind=${kind}]`, sh);
      slot.classList.toggle('done', !!held[kind]);
      $('img', slot)?.remove();
      if (held[kind]) {
        const img = new Image();
        img.alt = t(`feed.photo.${kind}`);
        img.src = URL.createObjectURL(held[kind]);
        slot.prepend(img);
      }
    }
  };
  $$('[data-photo]', sh).forEach(
    (inp) =>
      (inp.onchange = () => {
        held[inp.dataset.photo] = inp.files[0] || held[inp.dataset.photo];
        inp.value = '';
        $('.form-error', sh)?.classList.add('hidden');
        show();
      })
  );
  show();
}
// Where the phone is, when it allows it (asked when the sheet opens).
function watchPosition() {
  const at = { coords: null };
  navigator.geolocation?.getCurrentPosition(
    (p) => (at.coords = p.coords),
    () => {},
    { enableHighAccuracy: true, timeout: 15000, maximumAge: 300000 }
  );
  return at;
}
// The proof of a feed exit: a bag when a numbered bag of that feed is open, both photos,
// the time on the phone and the place.
function feedProof(form, r, bags, held, at) {
  if (bags.some((b) => b.feed_id === r.item_id) && !form.bag_number) throw Object.assign(new Error('bag'), { code: 'bag_required' });
  if (!held.scale || !held.feeders) throw Object.assign(new Error('photos'), { code: 'photos_required' });
  r.bag_number = form.bag_number ? Number(form.bag_number) : null;
  r.captured_at = Date.now();
  if (at.coords) Object.assign(r, { gps_lat: at.coords.latitude, gps_lng: at.coords.longitude, gps_accuracy: at.coords.accuracy ?? null });
}
async function addPhotoPair(id, farmId, held) {
  const rec = { id, farm_id: farmId };
  await addPhotos('stock_movements', rec, [held.scale], null, { kind: 'scale' });
  await addPhotos('stock_movements', rec, [held.feeders], null, { kind: 'feeders' });
}

// Giving feed: the product, the kilos (the rest of today's ration), the number of the
// bag it comes from, the photo of the bag on the scale and the photo of the feeders.
// The time and, when the phone allows it, the position are kept with it.
export function feedSheet(d, target, row) {
  const day = today();
  const farmId = row.farm_id;
  const f = feedingToday(d, farmId, day).find((x) => x.row.id === row.id);
  const left = f ? Math.max(0, Math.round((f.ration.kg - f.given) * 100) / 100) : null;
  const bags = openBags(d, farmId, day).sort((a, b) => (b.feed_id === f?.ration.feedId) - (a.feed_id === f?.ration.feedId) || a.bag_number - b.bag_number);
  const held = { scale: null, feeders: null };
  const at = watchPosition();
  newRecord(d, {
    table: 'stock_movements',
    farmId,
    title: t('feed.title', { name: nameOf(target, row) }),
    intro: `${f ? `<p class="hint" style="margin-top:-8px">${esc(t('feed.ration', { kg: formatNumber(f.ration.kg), given: formatNumber(f.given) }))}</p>` : ''}${bagSelectHtml(d, bags)}`,
    fields: [
      ['item_id', { required: true, label: t('feed.product'), value: f?.ration.feedId || bags[0]?.feed_id || null, filter: (i) => i.type === 'feed' }],
      ['quantity', { label: t('feed.kilos'), value: left || null }],
      ['note'],
    ],
    fixed: { type: 'exit', date: day, unit_id: null, [target === 'batches' ? 'batch_id' : 'animal_id']: row.id },
    extra: photoPairHtml(t('feed.photosHint')),
    saved: t('feed.saved'),
    mount: (sh) => wirePhotoPair(sh, held),
    prepare: (form, r) => {
      feedProof(form, r, bags, held, at);
      return held;
    },
    after: (id, r, photos) => addPhotoPair(id, farmId, photos),
  });
}

// Feed (a ground mix, often) given at once to several batches and animals: the kilos
// weighed once, the lines that ate from it, the two photos once. One exit per batch or
// animal, sharing a group id, so rations, costs and margins stay right for each.
export function groupFeedSheet(d, farmId) {
  const day = today();
  const groups = feedGroups(d, farmId, day);
  const bags = openBags(d, farmId, day).sort((a, b) => a.bag_number - b.bag_number);
  const feeds = d.rows.items.filter((i) => i.farm_id === farmId && i.type === 'feed');
  const usual = feeds.find((i) => /m[ée]lange|broy/i.test(i.name)) || null;
  const held = { scale: null, feeders: null };
  const at = watchPosition();
  const chosen = new Set();
  const members = () => groups.filter((g) => chosen.has(g.key)).flatMap((g) => g.members);
  const num = (v) => Number(String(v ?? '').replace(',', '.').replace(/\s/g, ''));
  const preview = (sh) => {
    const kg = num($('[name=quantity]', sh).value);
    const shares = kg > 0 ? shareFeed(members(), kg) : [];
    for (const g of groups) {
      const part = shares.filter((x) => g.members.some((m) => m.row.id === x.row.id)).reduce((n, x) => n + x.kg, 0);
      $(`[data-share="${g.key}"]`, sh).textContent = chosen.has(g.key) && kg > 0 ? t('stock.kg', { n: formatNumber(Math.round(part * 100) / 100) }) : '';
    }
    const byRation = members().length > 0 && members().every((m) => m.ration > 0);
    $('[data-how]', sh).textContent = chosen.size ? t(byRation ? 'group.byRation' : 'group.byHeads') : '';
  };
  const line = (g) => {
    const heads = g.members.reduce((n, m) => n + m.heads, 0);
    const ration = g.members.every((m) => m.ration > 0) ? g.members.reduce((n, m) => n + m.ration, 0) : null;
    const sub = [g.members[0].target === 'animals' ? t('group.animals', { n: heads }) : t('group.heads', { n: heads }), ration ? t('group.ration', { kg: formatNumber(Math.round(ration * 100) / 100) }) : t('group.noRation')];
    return `<label class="row check-row"><input type="checkbox" data-pick="${esc(g.key)}"><span class="label">${esc(g.name)}<small>${esc(sub.join(' · '))}</small></span><span class="value" data-share="${esc(g.key)}"></span></label>`;
  };
  newRecord(d, {
    table: 'stock_movements',
    farmId,
    title: t('group.title'),
    intro: `<p class="hint" style="margin-top:-8px">${esc(t('group.explain'))}</p>${bagSelectHtml(d, bags)}`,
    fields: [
      ['item_id', { required: true, label: t('feed.product'), value: usual?.id || null, filter: (i) => i.type === 'feed' }],
      ['quantity', { label: t('group.kilos'), hint: t('group.kilosHint') }],
    ],
    fixed: { type: 'exit', date: day, unit_id: null },
    extra: `<div class="group-title" style="margin-top:0">${esc(t('group.who'))}</div>
      ${groups.length ? `<div class="card rows" data-picks>${groups.map(line).join('')}</div>` : `<p class="hint">${esc(t('group.nobody'))}</p>`}
      <p class="hint" data-how style="margin:6px 4px 14px"></p>
      ${photoPairHtml(t('group.photosHint'))}
      ${fieldHtml(d, 'stock_movements', 'note', null, farmId)}`,
    saved: t('group.saved'),
    mount: (sh) => {
      wirePhotoPair(sh, held);
      $$('[data-pick]', sh).forEach((c) => {
        c.checked = chosen.has(c.dataset.pick);
        c.onchange = () => {
          c.checked ? chosen.add(c.dataset.pick) : chosen.delete(c.dataset.pick);
          preview(sh);
        };
      });
      $('[name=quantity]', sh).addEventListener('input', () => preview(sh));
      preview(sh);
    },
    prepare: (form, r) => {
      if (!chosen.size) throw Object.assign(new Error('nobody'), { code: 'group_nobody' });
      feedProof(form, r, bags, held, at);
      if (String(form.note || '').trim()) r.note = String(form.note).trim().slice(0, 500);
      r.group_id = uuid();
      return { held, shares: shareFeed(members(), r.quantity).filter((x) => x.kg > 0) };
    },
    summary: (r, p) => p.shares.map((x) => [nameOf(x.target, x.row), t('stock.kg', { n: formatNumber(x.kg) })]),
    // The first share is the row saved by the sheet (with the photos), the others follow.
    before: (r, p) => {
      const [first] = p.shares;
      r.quantity = first.kg;
      r[first.target === 'batches' ? 'batch_id' : 'animal_id'] = first.row.id;
    },
    after: async (id, r, p) => {
      await addPhotoPair(id, farmId, p.held);
      const { batch_id, animal_id, quantity, ...base } = r;
      for (const x of p.shares.slice(1)) await mutate('stock_movements', uuid(), { ...base, quantity: x.kg, [x.target === 'batches' ? 'batch_id' : 'animal_id']: x.row.id });
    },
  });
}
