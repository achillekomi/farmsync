// Breeding: "Check a couple" before a mating (owner), matings with their expected
// birth, and the breeding males with their line colour and young.
import { $, esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { openSheet, closeSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { today, formatDate } from '../format.js';
import { roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { can } from '../../shared/tables.js';
import { familyProblem, matingState, animalStatus, lineColour, ageOn, addDays } from '../../shared/livestock.js';
import { animalPicker } from '../ui/animal-pick.js';
import { newRecord } from '../ui/record.js';
import { rowName } from '../ui/fields.js';

const present = (d, farmId, sex) =>
  d.rows.animals.filter((a) => a.farm_id === farmId && a.sex === sex && animalStatus(d, a) === 'present').sort((a, b) => a.tag.localeCompare(b.tag));

// The family check as a line of text: green when the pair may breed.
export function checkText(d, female, male) {
  const p = familyProblem(d, female, male);
  return p ? { ok: false, text: t(`family.${p.code}`) } : { ok: true, text: t('family.ok') };
}

export function breedingView(d, content) {
  setChrome({ title: t('breeding.title'), back: true });
  const farms = d.farms.filter((f) => can('matings', roleOn(f.id), 'read') && d.rows.animals.some((a) => a.farm_id === f.id));
  if (!farms.length) {
    content.innerHTML = `<div class="empty">${icon('heart')}<strong>${esc(t('breeding.noneTitle'))}</strong>${esc(t('breeding.noneText'))}</div>`;
    return;
  }
  const day = today();
  content.innerHTML = farms
    .map((farm) => {
      const role = roleOn(farm.id);
      const matings = d.rows.matings.filter((m) => m.farm_id === farm.id).sort((a, b) => b.date.localeCompare(a.date));
      const males = present(d, farm.id, 'male');
      const tag = (id) => d.byId.animals.get(id)?.tag || '?';
      const matingRows = matings.slice(0, 30).map((m) => {
        const s = matingState(d, m);
        const check = checkText(d, d.byId.animals.get(m.female_id), d.byId.animals.get(m.male_id));
        const late = !s.born && s.expected && s.expected < addDays(day, -7);
        return `<a class="row" href="#/animal/${esc(m.female_id)}"><span class="label"><b>${esc(tag(m.female_id))}</b> × ${esc(tag(m.male_id))} · ${esc(formatDate(m.date))}
          <small class="${!check.ok || late ? 'late' : ''}">${esc(!check.ok ? check.text : s.born ? t('breeding.born') : s.expected ? t(late ? 'breeding.late' : 'breeding.expected', { date: formatDate(s.expected) }) : '')}</small></span>
          ${d.pending.has(m.id) ? '<span class="unsent"></span>' : ''}${icon('chev')}</a>`;
      });
      // A male whose daughters reach breeding age should be changed (or moved).
      const maleRows = males.map((m) => {
        const sp = d.byId.species.get(m.species_id);
        const daughters = d.rows.animals.filter((a) => a.father_id === m.id && a.sex === 'female' && animalStatus(d, a) === 'present');
        const soon = sp?.breeding_age_days && daughters.some((a) => (ageOn('animals', a, day) ?? 0) >= sp.breeding_age_days - 30);
        const young = d.rows.animals.filter((a) => a.father_id === m.id).length;
        const colour = lineColour(d, m);
        return `<a class="row" href="#/animal/${esc(m.id)}"><span class="label"><b>${esc(m.tag)}</b> ${esc(sp?.name || '')}
          <small class="${soon ? 'late' : ''}">${esc([colour ? t('herd.line', { colour: rowName(d, 'collar_colours', d.byId.collar_colours.get(colour)) }) : t('herd.noLine'), t('herd.young', { n: young }), soon ? t('breeding.changeMale') : null].filter(Boolean).join(' · '))}</small></span>${icon('chev')}</a>`;
      });
      const checks = can('couple_checks', role, 'read') ? d.rows.couple_checks.filter((c) => c.farm_id === farm.id).sort((a, b) => b.date.localeCompare(a.date) || b.created_at - a.created_at).slice(0, 5) : [];
      return `${farms.length > 1 ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
        <div class="actions">
          ${can('couple_checks', role, 'create') ? `<button class="btn primary block big" data-check="${esc(farm.id)}">${icon('check')}${esc(t('breeding.check'))}</button>` : ''}
          ${can('matings', role, 'create') ? `<button class="btn quiet block" data-mate="${esc(farm.id)}">${icon('heart')}${esc(t('breeding.new'))}</button>` : ''}
        </div>
        <div class="group-title">${esc(t('breeding.matings'))}</div>
        ${matingRows.length ? `<div class="card rows">${matingRows.join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('breeding.noMatings'))}</p>`}
        <div class="group-title">${esc(t('breeding.males'))}</div>
        ${maleRows.length ? `<div class="card rows">${maleRows.join('')}</div>` : `<p class="hint" style="margin:0 4px">${esc(t('breeding.noMales'))}</p>`}
        ${checks.length ? `<div class="group-title">${esc(t('breeding.checks'))}</div><div class="card rows">${checks
          .map((c) => `<div class="row"><span class="label">${esc(tag(c.female_id))} × ${esc(tag(c.male_id))} · ${esc(formatDate(c.date))}<small>${esc(c.problem ? t(`family.${c.problem}`) : t('family.ok'))}</small></span>
            <span class="status ${c.result === 'ok' ? 'done' : 'refused'}">${esc(t(`enum.${c.result}`))}</span></div>`)
          .join('')}</div>` : ''}`;
    })
    .join('');
  content.querySelectorAll('[data-check]').forEach((b) => (b.onclick = () => coupleSheet(d, b.dataset.check)));
  content.querySelectorAll('[data-mate]').forEach((b) => (b.onclick = () => matingSheet(d, b.dataset.mate)));
}

const options = (list, sel) => list.map((a) => `<option value="${esc(a.id)}" ${a.id === sel ? 'selected' : ''}>${esc(a.tag)}</option>`).join('');

// "Check a couple": the answer shows as soon as both are chosen; the owner keeps it,
// and can record the mating straight away when it is allowed.
function coupleSheet(d, farmId) {
  const females = present(d, farmId, 'female');
  const males = present(d, farmId, 'male');
  const sh = openSheet(
    `<h3>${esc(t('breeding.check'))}</h3><p class="hint" style="margin-top:-8px">${esc(t('breeding.checkExplain'))}</p>
     <label class="field"><span>${esc(t('col.female_id'))}</span><select class="input" name="female_id"><option value=""></option>${options(females)}</select></label>
     <label class="field"><span>${esc(t('col.male_id'))}</span><select class="input" name="male_id"><option value=""></option>${options(males)}</select></label>
     <p class="verdict hidden" role="status" data-verdict></p>
     <button class="btn primary block" data-save disabled>${esc(t('breeding.saveCheck'))}</button>`
  );
  const f = $('[name=female_id]', sh);
  const m = $('[name=male_id]', sh);
  const verdict = $('[data-verdict]', sh);
  const save = $('[data-save]', sh);
  const show = () => {
    const ready = f.value && m.value;
    save.disabled = !ready;
    verdict.classList.toggle('hidden', !ready);
    if (!ready) return;
    const c = checkText(d, d.byId.animals.get(f.value), d.byId.animals.get(m.value));
    verdict.className = `verdict ${c.ok ? 'ok' : 'bad'}`;
    verdict.innerHTML = `${icon(c.ok ? 'check' : 'x')}<span>${esc(c.text)}</span>`;
  };
  pickCouple(d, f, m);
  f.addEventListener('change', show);
  m.addEventListener('change', show);
  save.onclick = async () => {
    const female = d.byId.animals.get(f.value);
    const male = d.byId.animals.get(m.value);
    const p = familyProblem(d, female, male);
    await mutate('couple_checks', uuid(), { farm_id: farmId, date: today(), female_id: female.id, male_id: male.id, result: p ? 'refused' : 'ok', problem: p?.code || null });
    closeSheet();
    toast(p ? t('breeding.checkSavedBad') : t('breeding.checkSavedOk'));
    if (!p && can('matings', roleOn(farmId), 'create')) setTimeout(() => matingSheet(d, farmId, { female_id: female.id, male_id: male.id }), 300);
  };
}

// A mating that happened. The family check shows in the form; a mating that really took
// place is kept even when the check fails (the owner sees it in red).
export function matingSheet(d, farmId, values = {}) {
  const female = d.byId.animals.get(values.female_id);
  const sh = newRecord(d, {
    table: 'matings',
    farmId,
    title: t('breeding.new'),
    fields: [
      ['female_id', { filter: (a) => a.sex === 'female' && animalStatus(d, a) === 'present' && (!female || a.species_id === female.species_id) }],
      ['male_id', { filter: (a) => a.sex === 'male' && animalStatus(d, a) === 'present' && (!female || a.species_id === female.species_id) }],
      ['date', { value: today() }],
      ['note'],
    ],
    values,
    extra: '<p class="verdict hidden" role="status" data-verdict></p>',
    saved: t('breeding.saved'),
  });
  const f = $('[name=female_id]', sh);
  const m = $('[name=male_id]', sh);
  const verdict = $('[data-verdict]', sh);
  const show = () => {
    if (!f.value || !m.value) return verdict.classList.add('hidden');
    const c = checkText(d, d.byId.animals.get(f.value), d.byId.animals.get(m.value));
    verdict.className = `verdict ${c.ok ? 'ok' : 'bad'}`;
    verdict.innerHTML = `${icon(c.ok ? 'check' : 'x')}<span>${esc(c.text)}</span>`;
  };
  pickCouple(d, f, m);
  f.addEventListener('change', show);
  m.addEventListener('change', show);
  show();
}

// The female and the male chosen by their photo; once one is chosen, the other list
// keeps only animals of her (or his) species.
function pickCouple(d, f, m) {
  const sp = (sel) => d.byId.animals.get(sel.value)?.species_id || null;
  const pf = animalPicker(d, f, { species: () => sp(m) });
  const pm = animalPicker(d, m, { species: () => sp(f) });
  f.addEventListener('change', () => pm?.refresh());
  m.addEventListener('change', () => pf?.refresh());
}
