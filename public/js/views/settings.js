// Settings of a farm (owners and admins): farm settings and every catalog. The same
// screens edit the "Modèle" template farm for admins. Everything works offline.
import { $, $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { formSheet, closeSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { TABLES, CATALOG_TABLES, FORMULA_COLS, can, canWriteCol, hiddenFor, formulaTotal, SHOWN_WHEN, notShown } from '../../shared/tables.js';
import { fieldHtml, readFields, displayValue, colLabel, rowName, siblingProblem } from '../ui/fields.js';
import { deleteSheet, historyHtml } from './history.js';
import { formatNumber } from '../format.js';
import { headsByHousing } from '../../shared/sites.js';

// Farm settings, in the order and groups the owner thinks of them.
const SECTIONS = [
  ['general', ['name', 'location', 'area_ha', 'owner_name', 'manager_name', 'default_language', 'languages', 'timezone']],
  ['weather', ['latitude', 'longitude']],
  ['cropAdvice', ['sowing1_from', 'sowing1_to', 'sowing2_from', 'sowing2_to', 'sowing_rain_mm', 'dry_spell_days']],
  ['water', ['water_source', 'pump_type', 'tank_count', 'tank_capacity_l', 'livestock_water_share']],
  ['generator', ['generator_model', 'generator_fuel', 'generator_kva', 'pump_power_kw', 'generator_l_per_hour', 'pump_flow_m3_per_hour', 'hour_meter', 'fuel_gap_alert_ratio']],
  ['alerts', ['cash_alert_threshold', 'fuel_alert_threshold_l', 'usage_alert_ratio', 'laying_alert_threshold', 'egg_weight_kg']],
  ['report', ['report_recipients', 'report_from', 'accountant_emails']],
  ['modules', ['module_livestock', 'module_layers', 'module_crops']],
  ['roi', ['roi_start_date', 'roi_tool_cost_year', 'roi_base_egg_loss_trays', 'roi_base_feed_loss_bags', 'roi_base_mortality', 'roi_base_laying', 'roi_hen_value']],
];

// Catalogs as the owner meets them, with the columns shown under each row's name.
const CATALOGS = [
  ['species', ['group_name', 'tracking', 'target_sale_age_days']],
  ['rations', ['day_from', 'grams_per_day', 'feed_id']],
  ['feed_formulas', ['made_or_bought', 'for_whom']],
  ['health_plan', ['age_days', 'repeat_every_days', 'product_id']],
  ['items', ['type', 'usual_unit_id', 'reference_price']],
  ['item_prices', ['unit_id', 'price']],
  ['units', ['kg_equivalent']],
  ['money_accounts', ['kind', 'opening_balance']],
  ['categories', ['direction']],
  ['customers', ['phone', 'opening_credit']],
  ['suppliers', ['phone']],
  ['workers', ['role', 'pay_type', 'daily_rate']],
  ['plots', ['kind', 'capacity_heads', 'area_m2']],
  ['crops', ['crop_type', 'days_to_first_harvest', 'irrigated']],
  ['diseases', ['alert']],
  ['collar_colours', []],
];
const GROUPED = { rations: 'species_id', health_plan: 'species_id' }; // listed under each species

export const canSetUp = (farmId) => can('farms', roleOn(farmId), 'update');

export function settingsView(d, farmId, table, content) {
  const farm = d.allFarms.find((f) => f.id === farmId);
  if (!farm || !canSetUp(farmId)) {
    setChrome({ title: t('settings.title'), back: true });
    content.innerHTML = `<div class="empty">${icon('farm')}<strong>${esc(t('settings.goneTitle'))}</strong></div>`;
    return;
  }
  if (table && CATALOG_TABLES.includes(table)) return catalogView(d, farm, table, content);
  setChrome({ title: farm.is_template ? t('settings.templateTitle') : t('settings.titleFor', { name: farm.name }), back: true });
  const role = roleOn(farmId);
  // Hidden from this role, and what doesn't fit the farm (no generator, no laying hens…).
  const hidden = [...hiddenFor('farms', role), ...(farm.is_template ? [] : notShown('farms', farm))];
  const count = (tb) => d.rows[tb].filter((r) => r.farm_id === farmId).length;
  content.innerHTML = `
    ${farm.is_template ? `<p class="hint callout">${esc(t('settings.templateExplain'))}</p>` : ''}
    ${SECTIONS.map(([key, cols]) => {
      const shown = cols.filter((c) => !hidden.includes(c));
      if (!shown.length) return '';
      return `<div class="group-title">${esc(t(`settings.section.${key}`))}</div>
        <button class="card rows block-btn" data-section="${key}">
          ${shown.map((c) => `<div class="row"><span class="label">${esc(colLabel('farms', c))}</span><span class="value">${esc(displayValue(d, 'farms', c, farm[c]))}</span></div>`).join('')}
        </button>`;
    }).join('')}
    <div class="group-title">${esc(t('settings.catalogs'))}</div>
    <p class="hint" style="margin:-4px 4px 8px">${esc(farm.is_template ? t('settings.catalogsTemplateHint') : t('settings.catalogsHint'))}</p>
    <div class="card rows">
      ${CATALOGS.map(
        ([tb]) => `<a class="row" href="#/settings/${esc(farmId)}/${tb}"><span class="label">${esc(t(`table.${tb}`))}<small>${esc(t(`table.${tb}.hint`))}</small></span>
          <span class="value">${count(tb)}</span>${icon('chev')}</a>`
      ).join('')}
    </div>
    ${historyHtml(d, 'farms', farmId)}
    ${!farm.is_template && can('farms', role, 'delete') ? `<button class="btn danger block" style="margin-top:24px" data-delete-farm>${esc(t('farms.delete'))}</button>` : ''}`;
  const delFarm = $('[data-delete-farm]', content);
  if (delFarm)
    delFarm.onclick = () => {
      // The server refuses it too; checking here just avoids a refused change.
      if (d.members.some((m) => m.farm_id === farmId)) return toast(t('err.farm_has_people'));
      deleteSheet('farms', farmId, farm.name, () => {
        toast(t('farms.deleted'));
        location.hash = '#/farms';
      });
    };
  $$('[data-section]', content).forEach(
    (b) =>
      (b.onclick = () => {
        // Only what this role may change (the report's sender address is the admin's).
        const cols = SECTIONS.find(([k]) => k === b.dataset.section)[1].filter((c) => !hidden.includes(c) && canWriteCol('farms', role, c));
        const weather = b.dataset.section === 'weather';
        const sh = formSheet(
          t(`settings.section.${b.dataset.section}`),
          cols.map((c) => fieldHtml(d, 'farms', c, farm[c], farmId)).join('') +
            (b.dataset.section === 'cropAdvice' ? `<p class="hint" style="margin:0 4px 14px">${esc(t('cropAdvice.hint'))}</p>` : '') +
            (weather ? `<button class="btn quiet block" type="button" style="margin:0 0 10px" data-here>${icon('pin')}${esc(t('weather.here'))}</button><p class="hint" style="margin:0 4px 14px">${esc(t('weather.hint'))}</p>` : ''),
          t('common.save'),
          async (f) => {
            const fields = readFields('farms', cols, f, farm);
            if (Object.keys(fields).length) await mutate('farms', farmId, fields);
            closeSheet();
            toast(t(weather && fields.latitude != null ? 'weather.saved' : 'settings.saved'));
          }
        );
        // "Use my position": the phone's GPS, standing on the farm.
        const here = $('[data-here]', sh);
        if (here)
          here.onclick = () => {
            if (!navigator.geolocation) return toast(t('weather.noGps'));
            here.disabled = true;
            navigator.geolocation.getCurrentPosition(
              (p) => {
                here.disabled = false;
                $('[name=latitude]', sh).value = p.coords.latitude.toFixed(5);
                $('[name=longitude]', sh).value = p.coords.longitude.toFixed(5);
              },
              () => {
                here.disabled = false;
                toast(t('weather.noGps'));
              },
              { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 }
            );
          };
      })
  );
}

function subtitle(d, table, row) {
  const cols = CATALOGS.find(([tb]) => tb === table)[1];
  if (table === 'rations')
    return [
      t('settings.days', { from: row.day_from, to: row.day_to }),
      row.grams_per_day != null ? t('settings.gramsPerDay', { g: formatNumber(row.grams_per_day) }) : null,
      row.feed_id ? displayValue(d, table, 'feed_id', row.feed_id) : null,
    ].filter(Boolean).join(' · ');
  if (table === 'health_plan')
    return [t('settings.atAge', { n: row.age_days }), row.repeat_every_days ? t('settings.every', { n: row.repeat_every_days }) : null, row.product_id ? displayValue(d, table, 'product_id', row.product_id) : null]
      .filter(Boolean)
      .join(' · ');
  return cols
    .filter((c) => row[c] !== null && row[c] !== undefined && row[c] !== '')
    .map((c) => (TABLES[table].cols[c].type === 'enum' || TABLES[table].cols[c].ref ? displayValue(d, table, c, row[c]) : `${colLabel(table, c)} : ${displayValue(d, table, c, row[c])}`))
    .join(' · ');
}

const titleOf = (d, table, row) => (table === 'rations' ? row.stage : table === 'health_plan' ? row.intervention : rowName(d, table, row));

function catalogView(d, farm, table, content) {
  if (table === 'plots' || table === 'sites') return plotsBySite(d, farm, content);
  const role = roleOn(farm.id);
  const canAdd = can(table, role, 'create');
  setChrome({ title: t(`table.${table}`), back: true, fab: canAdd ? { label: t('settings.add'), onClick: () => rowSheet(d, farm, table) } : null });
  const rows = d.rows[table].filter((r) => r.farm_id === farm.id);
  const sortKey = (r) => (table === 'rations' ? String(r.day_from).padStart(6, '0') : table === 'health_plan' ? String(r.age_days).padStart(6, '0') : titleOf(d, table, r));
  rows.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  const rowHtml = (r) => `<button class="row" data-row="${esc(r.id)}"><span class="label">${esc(titleOf(d, table, r))}<small>${esc(subtitle(d, table, r))}</small></span>
      ${d.pending.has(r.id) ? `<span class="unsent" title="${esc(t('common.notSent'))}"></span>` : ''}${icon('chev')}</button>`;
  let body;
  if (!rows.length) body = `<div class="empty">${icon('list')}<strong>${esc(t('settings.emptyTitle'))}</strong>${esc(canAdd ? t('settings.emptyText') : '')}</div>`;
  else if (GROUPED[table]) {
    const groups = new Map();
    for (const r of rows) {
      const k = r[GROUPED[table]];
      groups.set(k, [...(groups.get(k) || []), r]);
    }
    body = [...groups]
      .map(([k, list]) => [displayValue(d, table, GROUPED[table], k), list])
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([title, list]) => `<div class="group-title">${esc(title)}</div><div class="card rows">${list.map(rowHtml).join('')}</div>`)
      .join('');
  } else body = `<div class="card rows">${rows.map(rowHtml).join('')}</div>`;
  content.innerHTML = `<p class="hint" style="margin:4px 4px 12px">${esc(t(`table.${table}.hint`))}</p>${body}`;
  $$('[data-row]', content).forEach((b) => (b.onclick = () => rowSheet(d, farm, table, d.byId[table].get(b.dataset.row))));
}

// What a new row proposes: a new plot goes into the site it was added from, or into the
// farm's site when it has only one.
function newDefault(d, farm, table, col, preset = {}) {
  if (col in preset) return preset[col];
  if (table !== 'plots' || col !== 'site_id') return null;
  const sites = d.rows.sites.filter((x) => x.farm_id === farm.id);
  return sites.length === 1 ? sites[0].id : null;
}

// Sites and housings in one screen: each site (tap it to rename it) with its fields and
// housings under it, and a button to add a housing right there; plots with no site last.
function plotsBySite(d, farm, content) {
  const role = roleOn(farm.id);
  const canSite = can('sites', role, 'create');
  const canPlot = can('plots', role, 'create');
  setChrome({ title: t('table.plots'), back: true, fab: canSite ? { label: t('settings.new.sites'), onClick: () => rowSheet(d, farm, 'sites') } : null });
  const byName = (a, b) => a.name.localeCompare(b.name);
  const sites = d.rows.sites.filter((x) => x.farm_id === farm.id).sort(byName);
  const plots = d.rows.plots.filter((p) => p.farm_id === farm.id).sort(byName);
  const ids = new Set(sites.map((x) => x.id));
  const rowHtml = (r) => `<button class="row" data-row="${esc(r.id)}"><span class="label">${esc(r.name)}<small>${esc(subtitle(d, 'plots', r))}</small></span>
      ${d.pending.has(r.id) ? `<span class="unsent" title="${esc(t('common.notSent'))}"></span>` : ''}${icon('chev')}</button>`;
  const block = (site, list) => `
    <div class="site-head">${site ? `<button class="group-title site-name" data-site="${esc(site.id)}">${esc(site.name)}${icon('chev')}</button>` : `<div class="group-title">${esc(t('sites.noSite'))}</div>`}
      <span class="hint">${esc(t('settings.plotsCount', { n: list.length }))}</span></div>
    ${site?.note ? `<p class="hint" style="margin:-4px 4px 8px">${esc(site.note)}</p>` : ''}
    <div class="card rows">${list.map(rowHtml).join('') || `<div class="row"><span class="label"><small>${esc(t('sites.noHousing'))}</small></span></div>`}
      ${site && canPlot ? `<button class="row add-row" data-add="${esc(site.id)}">${icon('plus')}<span class="label">${esc(t('settings.addInSite', { site: site.name }))}</span></button>` : ''}</div>`;
  const loose = plots.filter((p) => !p.site_id || !ids.has(p.site_id));
  content.innerHTML = `<p class="hint" style="margin:4px 4px 12px">${esc(t('settings.plotsBySiteHint'))}</p>
    ${sites.map((site) => block(site, plots.filter((p) => p.site_id === site.id))).join('')}
    ${loose.length ? block(null, loose) : ''}
    ${!sites.length && !loose.length ? `<div class="empty">${icon('list')}<strong>${esc(t('settings.emptyTitle'))}</strong></div>` : ''}`;
  $$('[data-row]', content).forEach((b) => (b.onclick = () => rowSheet(d, farm, 'plots', d.byId.plots.get(b.dataset.row))));
  $$('[data-site]', content).forEach((b) => (b.onclick = () => rowSheet(d, farm, 'sites', d.byId.sites.get(b.dataset.site))));
  $$('[data-add]', content).forEach((b) => (b.onclick = () => rowSheet(d, farm, 'plots', null, { site_id: b.dataset.add })));
}

// Add or change one catalog row; the owner may delete it (with a reason).
function rowSheet(d, farm, table, row, preset = {}) {
  const role = roleOn(farm.id);
  const canEdit = row ? can(table, role, 'update') : can(table, role, 'create');
  const cols = Object.keys(TABLES[table].cols).filter((c) => c !== 'farm_id');
  const canDelete = row && can(table, role, 'delete');
  const sh = formSheet(
    row ? titleOf(d, table, row) : t(`settings.new.${table}`),
    `<fieldset ${canEdit ? '' : 'disabled'} style="border:0;padding:0;margin:0">${cols.map((c) => fieldHtml(d, table, c, row ? row[c] : newDefault(d, farm, table, c, preset), farm.id)).join('')}</fieldset>
     ${table === 'feed_formulas' ? `<p class="hint" data-total></p>` : ''}
     ${row ? historyHtml(d, table, row.id) : ''}`,
    canEdit ? t('common.save') : t('common.close'),
    async (f) => {
      if (!canEdit) return closeSheet();
      // What doesn't apply to the choice made (heads of a field…) is emptied.
      for (const c of notShown(table, f)) f[c] = '';
      const fields = readFields(table, cols, f, row);
      const merged = { ...(row || {}), ...fields, farm_id: farm.id };
      const problem = TABLES[table].check?.(merged) || siblingProblem(d, table, merged, row?.id);
      if (problem) throw problem;
      if (!row) await mutate(table, uuid(), { farm_id: farm.id, ...fields });
      else if (Object.keys(fields).length) await mutate(table, row.id, fields);
      closeSheet();
      toast(row ? t('settings.saved') : t('settings.added'));
    },
    canDelete ? `<button class="btn danger block" type="button" style="margin-top:8px" data-del>${esc(t('settings.delete'))}</button>` : ''
  );
  // Only the fields that fit the choice made: a field has a surface, a housing heads,
  // a health product its doses (SHOWN_WHEN in shared/tables.js).
  const rules = SHOWN_WHEN[table];
  if (rules) {
    const fieldOf = (c) => $(`[name=${c}]`, sh)?.closest('.field');
    const fit = () => {
      const values = Object.fromEntries([...new Set(Object.values(rules).map(([by]) => by))].map((by) => [by, $(`[name=${by}]`, sh)?.value ?? '']));
      const off = new Set(notShown(table, values));
      for (const c of Object.keys(rules)) fieldOf(c)?.classList.toggle('hidden', off.has(c));
    };
    for (const by of new Set(Object.values(rules).map(([b]) => b))) $(`[name=${by}]`, sh)?.addEventListener('change', fit);
    fit();
  }
  const delBtn = $('[data-del]', sh);
  if (delBtn)
    delBtn.onclick = () => {
      // A housing that still holds animals, or a site that still has plots: empty it first.
      const heads = table === 'plots' ? headsByHousing(d, farm.id).get(row.id) || 0 : 0;
      if (heads) return toast(t('settings.housingNotEmpty', { n: formatNumber(heads) }));
      const inSite = table === 'sites' ? d.rows.plots.filter((p) => p.site_id === row.id).length : 0;
      if (inSite) return toast(t('settings.siteNotEmpty', { n: inSite }));
      deleteSheet(table, row.id, titleOf(d, table, row), () => toast(t('settings.deleted')));
    };
  if (table === 'feed_formulas') {
    const show = () => {
      const vals = Object.fromEntries(FORMULA_COLS.map((c) => [c, Number(($(`[name=${c}]`, sh).value || '0').replace(',', '.')) || 0]));
      const total = Math.round(formulaTotal(vals) * 100) / 100;
      $('[data-total]', sh).textContent = t('settings.formulaTotal', { total: formatNumber(total) });
      $('[data-total]', sh).style.color = Math.abs(total - 100) > 0.05 ? 'var(--danger)' : '';
    };
    FORMULA_COLS.forEach((c) => $(`[name=${c}]`, sh).addEventListener('input', show));
    show();
  }
}
