// Farms list (with the "Modèle" template for admins), new farm, owner-only notes.
// A farm's settings and catalogs are in views/settings.js.
import { $, $$, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { formSheet, closeSheet, openSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t, LANG_NAMES } from '../i18n.js';
import { relTime } from '../format.js';
import { userName, byCreated } from '../data.js';
import { isAdmin, roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { can } from '../../shared/tables.js';
import { ui } from './tasks.js';
import { canSetUp } from './settings.js';
import { openReports, canAnswer } from './reports.js';

export function farmsView(d, content) {
  setChrome({ title: t('nav.farms'), tab: 'farms', fab: isAdmin() ? { label: t('farms.new'), onClick: () => farmSheet() } : null });
  const template = d.allFarms.find((f) => f.is_template);
  const templateCard = template
    ? `<div class="group-title">${esc(t('farms.templateGroup'))}</div><div class="card"><a class="row" href="#/settings/${esc(template.id)}">
        <span class="label"><b style="font-weight:650">${esc(template.name)}</b><small>${esc(t('farms.templateHint'))}</small></span>${icon('chev')}</a></div>`
    : '';
  if (!d.farms.length) {
    content.innerHTML = `<div class="empty">${icon('farm')}<strong>${esc(isAdmin() ? t('farms.emptyTitle') : t('tasks.waitingFarmTitle'))}</strong>${esc(
      isAdmin() ? t('farms.emptyText') : t('tasks.waitingFarmText')
    )}</div>${templateCard}`;
    return;
  }
  content.innerHTML = `<div class="list">${d.farms
    .map((f) => {
      const open = d.tasks.filter((x) => x.farm_id === f.id && x.status !== 'done').length;
      const people = d.members.filter((m) => m.farm_id === f.id).length;
      const role = roleOn(f.id);
      const notes = can('farm_notes', role, 'read') ? d.notes.filter((n) => n.farm_id === f.id).length : null;
      const reports = canAnswer(f.id) ? openReports(d, f.id).length : 0;
      return `<div class="card"><div style="display:flex;align-items:center">
        <button class="row" data-farm="${esc(f.id)}" style="flex:1">
          <span class="label"><b style="font-weight:650">${esc(f.name)}</b>
          <small>${f.location ? `${esc(f.location)}. ` : ''}${esc(t('farms.summary', { open, people }))}${role !== 'admin' ? ` · ${esc(t(`role.${role}`))}` : ''}</small></span>
          ${d.pending.has(f.id) ? '<span class="unsent" style="margin:0"></span>' : ''}${icon('chev')}
        </button>
        ${notes !== null ? `<button class="icon-btn" data-notes="${esc(f.id)}" aria-label="${esc(t('notes.title'))}" style="margin-right:2px">${icon('note')}</button>` : ''}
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
      ui.filter = 'active';
      location.hash = '#/tasks';
    }
  };
  $$('[data-notes]', content).forEach((b) => (b.onclick = () => notesSheet(d, b.dataset.notes)));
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
       .join('')}</select></label>`,
    t('farms.add'),
    async (f) => {
      if (!f.name.trim()) throw Object.assign(new Error('Name'), { code: 'name_required' });
      await mutate('farms', uuid(), { name: f.name.trim(), location: f.location.trim() || null, default_language: f.default_language });
      closeSheet();
      toast(t('farms.added'));
    }
  );
}

// Owner-only notes: never sent to managers' phones (the server filters them).
function notesSheet(d, farmId) {
  const notes = d.notes.filter((n) => n.farm_id === farmId).sort(byCreated);
  const canAdd = can('farm_notes', roleOn(farmId), 'create');
  const sh = openSheet(
    `<h3>${esc(t('notes.title'))}</h3><p class="hint" style="margin-top:-8px">${esc(t('notes.explain'))}</p>
     <div class="card" style="padding:0 16px;margin-bottom:12px">${
       notes.length
         ? notes.map((n) => `<div class="comment"><div style="flex:1"><div class="who"><b>${esc(userName(d, n.created_by))}</b> ${esc(relTime(n.created_at))}</div><p>${esc(n.body)}</p></div></div>`).join('')
         : `<p class="hint" style="padding:14px 0;margin:0">${esc(t('notes.empty'))}</p>`
     }</div>
     ${canAdd ? `<form><textarea class="input" name="body" rows="3" maxlength="5000" aria-label="${esc(t('notes.new'))}"></textarea>
       <button class="btn primary block" style="margin-top:8px" type="submit">${esc(t('notes.add'))}</button></form>` : ''}`
  );
  const form = $('form', sh);
  if (form)
    form.onsubmit = async (e) => {
      e.preventDefault();
      const body = form.body.value.trim();
      if (!body) return;
      await mutate('farm_notes', uuid(), { farm_id: farmId, body });
      closeSheet();
      toast(t('notes.added'));
    };
}
