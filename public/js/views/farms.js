// Farms list (with the "Modèle" template for admins) and new farm. A farm's settings
// and catalogs are in views/settings.js.
import { TIMEZONES } from '../../shared/countries.js';
import { esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { formSheet, closeSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t, LANG_NAMES } from '../i18n.js';
import { isAdmin, roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { isActiveBatch, isPresent } from '../../shared/livestock.js';
import { ui } from './animals.js';
import { canSetUp } from './settings.js';
import { openReports, canAnswer } from './reports.js';

export function farmsView(d, content) {
  setChrome({ title: t('nav.farms'), tab: 'me', back: true, fab: isAdmin() ? { label: t('farms.new'), onClick: () => farmSheet() } : null });
  const template = d.allFarms.find((f) => f.is_template);
  const templateCard = template
    ? `<div class="group-title">${esc(t('farms.templateGroup'))}</div><div class="card"><a class="row" href="#/settings/${esc(template.id)}">
        <span class="label"><b style="font-weight:650">${esc(template.name)}</b><small>${esc(t('farms.templateHint'))}</small></span>${icon('chev')}</a></div>`
    : '';
  if (!d.farms.length) {
    content.innerHTML = `<div class="empty">${icon('farm')}<strong>${esc(isAdmin() ? t('farms.emptyTitle') : t('herd.waitingFarmTitle'))}</strong>${esc(
      isAdmin() ? t('farms.emptyText') : t('herd.waitingFarmText')
    )}</div>${templateCard}`;
    return;
  }
  content.innerHTML = `<div class="list">${d.farms
    .map((f) => {
      const batches = d.rows.batches.filter((b) => b.farm_id === f.id && isActiveBatch(b)).length;
      const animals = d.rows.animals.filter((a) => a.farm_id === f.id && isPresent(d, a)).length;
      const people = d.members.filter((m) => m.farm_id === f.id).length;
      const role = roleOn(f.id);
      const reports = canAnswer(f.id) ? openReports(d, f.id).length : 0;
      return `<div class="card"><div style="display:flex;align-items:center">
        <button class="row" data-farm="${esc(f.id)}" style="flex:1">
          <span class="label"><b style="font-weight:650">${esc(f.name)}</b>
          <small>${f.location ? `${esc(f.location)}. ` : ''}${esc(t('farms.summaryHerd', { batches, animals, people }))}${role !== 'admin' ? ` · ${esc(t(`role.${role}`))}` : ''}</small></span>
          ${d.pending.has(f.id) ? '<span class="unsent" style="margin:0"></span>' : ''}${icon('chev')}
        </button>
        ${canSetUp(f.id) ? `<a class="icon-btn" href="#/settings/${esc(f.id)}" aria-label="${esc(t('farms.settingsNamed', { name: f.name }))}" style="margin-right:6px">${icon('gear')}</a>` : ''}
        </div>
        ${reports ? `<a class="row todo" href="#/reports">${icon('flag')}<span class="label">${esc(t('farms.reportsOpen', { n: reports }))}</span>${icon('chev')}</a>` : ''}
      </div>`;
    })
    .join('')}</div>${templateCard}`;
  content.onclick = (e) => {
    const farmEl = e.target.closest('[data-farm]');
    if (farmEl) {
      ui.farm = farmEl.dataset.farm;
      ui.all = false;
      location.hash = '#/animals';
    }
  };
}

// A new farm (admins). Its catalogs and settings come from the template; the rest is
// set in the farm's Settings.
function farmSheet() {
  const langs = Object.entries(LANG_NAMES);
  formSheet(
    t('farms.new'),
    `<p class="hint" style="margin-top:-8px">${esc(t('farms.newExplain'))}</p>
     <label class="field"><span>${esc(t('farms.name'))}</span><input class="input" name="name" maxlength="120"></label>
     <label class="field"><span>${esc(t('farms.location'))}</span><input class="input" name="location" maxlength="120" placeholder="${esc(t('farms.locationHint'))}"></label>
     <label class="field"><span>${esc(t('farms.language'))}</span><select class="input" name="default_language">${langs
       .map(([k, v]) => `<option value="${k}" ${k === 'fr' ? 'selected' : ''}>${esc(v)}</option>`)
       .join('')}</select></label>
     <label class="field"><span>${esc(t('farms.country'))}</span><select class="input" name="timezone">${TIMEZONES.map(
       (z, i) => `<option value="${esc(z)}" ${i === 0 ? 'selected' : ''}>${esc(t(`enum.${z}`))}</option>`
     ).join('')}</select></label>
     <p class="hint">${esc(t('farms.countryHint'))}</p>`,
    t('farms.add'),
    async (f) => {
      if (!f.name.trim()) throw Object.assign(new Error('Name'), { code: 'name_required' });
      await mutate('farms', uuid(), { name: f.name.trim(), location: f.location.trim() || null, default_language: f.default_language, timezone: TIMEZONES.includes(f.timezone) ? f.timezone : TIMEZONES[0] });
      closeSheet();
      toast(t('farms.added'));
    }
  );
}
