// People and access (online only): admins manage everyone, owners the people of their farms.
import { $, $$, esc, icon, initials } from '../ui/dom.js';
import { formSheet, closeSheet, openSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t, errorText } from '../i18n.js';
import { currentUser, isAdmin, roleOn } from '../auth.js';
import { apiGet, apiPost, apiPatch, request, isOnline } from '../api.js';
import { syncNow } from '../sync.js';
import { FARM_ROLES } from '../../shared/tables.js';
import { profileOf } from '../../shared/countries.js';

const managedFarms = (d) => d.farms.filter((f) => !d.pending.has(f.id) && (isAdmin() || roleOn(f.id) === 'owner'));
const roleOptions = (current) => FARM_ROLES.map((r) => `<option value="${r}" ${r === current ? 'selected' : ''}>${esc(t(`role.${r}`))}</option>`).join('');

export async function peopleSheet(d) {
  if (!isOnline()) return toast(t('err.offline'));
  let people;
  try {
    people = (await apiGet('/api/people')).people;
  } catch (e) {
    return toast(errorText(e));
  }
  const me = currentUser();
  const describe = (p) =>
    p.is_admin
      ? t('role.admin')
      : p.farms.map((f) => `${t(`role.${f.role}`)}, ${d.farmMap.get(f.farm_id)?.name || '?'}`).join(' · ') || t('people.noFarm');
  openSheet(
    `<h3>${esc(t('people.manage'))}</h3>
     <div class="card rows">${people
       .map(
         (p) => `<div class="row"><span class="avatar">${esc(initials(p.name))}</span>
         <span class="label">${esc(p.name)}<small>${esc(describe(p))}${p.phone || p.email ? ` · ${esc(p.phone || p.email)}` : ''}</small></span>
         ${p.id === me.id ? '' : `<button class="icon-btn" data-edit-person="${esc(p.id)}" aria-label="${esc(t('people.editNamed', { name: p.name }))}">${icon('edit')}</button>
         <button class="switch" role="switch" aria-label="${esc(t('people.accessFor', { name: p.name }))}" aria-checked="${!!p.active}" data-access="${esc(p.id)}"></button>`}</div>`
       )
       .join('')}</div>
     <p class="hint">${esc(t('people.accessHint'))}</p>
     <button class="btn primary block" id="add-person">${esc(t('people.add'))}</button>`,
    (sh) => {
      $$('[data-access]', sh).forEach(
        (b) =>
          (b.onclick = async () => {
            const on = b.getAttribute('aria-checked') !== 'true';
            try {
              await apiPatch(`/api/people/${b.dataset.access}`, { active: on });
              b.setAttribute('aria-checked', on);
              toast(on ? t('people.accessOn') : t('people.accessOff'));
            } catch (e) {
              toast(errorText(e));
            }
          })
      );
      $$('[data-edit-person]', sh).forEach((b) => (b.onclick = () => editPersonSheet(d, people.find((p) => p.id === b.dataset.editPerson))));
      $('#add-person', sh).onclick = () => addPersonSheet(d);
    }
  );
}

function addPersonSheet(d) {
  const farms = managedFarms(d);
  if (!farms.length) return toast(t('people.syncFarmsFirst'));
  formSheet(
    t('people.add'),
    `<label class="field"><span>${esc(t('people.name'))}</span><input class="input" name="name" maxlength="80"></label>
     <label class="field"><span>${esc(t('people.phone'))}</span><input class="input" name="phone" type="tel" inputmode="tel" autocomplete="off">
     <small class="hint" id="phone-hint"></small></label>
     <label class="field"><span>${esc(t('people.email'))}</span><input class="input" name="email" type="email" inputmode="email" autocomplete="off"><small class="hint">${esc(t('people.identifierHint'))}</small></label>
     <div style="display:flex;gap:10px">
       <label class="field" style="flex:1"><span>${esc(t('common.farm'))}</span><select class="input" name="farm_id">${farms.map((f) => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('')}</select></label>
       <label class="field" style="flex:1"><span>${esc(t('people.role'))}</span><select class="input" name="role">${roleOptions('manager')}</select></label>
     </div>
     <label class="field"><span id="secret-label">${esc(t('people.tempPin'))}</span><input class="input" name="secret" type="text" autocomplete="off" inputmode="numeric">
     <small class="hint" id="secret-hint">${esc(t('people.pinHint'))}</small></label>`,
    t('people.addButton'),
    async (f) => {
      const owner = f.role === 'owner';
      await apiPost('/api/people', {
        name: f.name,
        phone: f.phone.trim() || undefined,
        email: f.email.trim() || undefined,
        farm_id: f.farm_id,
        role: f.role,
        secret_kind: owner ? 'password' : 'pin',
        secret: f.secret,
      });
      closeSheet();
      toast(t('people.added', { name: f.name }));
      syncNow();
    }
  );
  // The phone number is typed without the code of the farm's country: it is added.
  const farmSel = $('.sheet select[name=farm_id]');
  const showPhoneHint = () => {
    const farm = farms.find((f) => f.id === farmSel.value);
    const { phone, timezone } = profileOf(farm);
    $('.sheet input[name=phone]').placeholder = phone.example;
    $('#phone-hint').textContent = t('people.phoneHint', { code: `+${phone.code}`, country: t(`enum.${timezone}`) });
  };
  farmSel.onchange = showPhoneHint;
  showPhoneHint();
  // Owners sign in with a password; managers and viewers with a PIN.
  const role = $('.sheet select[name=role]');
  role.onchange = () => {
    const owner = role.value === 'owner';
    $('#secret-label').textContent = owner ? t('people.tempPassword') : t('people.tempPin');
    $('#secret-hint').textContent = owner ? t('people.passwordHint') : t('people.pinHint');
    $('.sheet input[name=secret]').inputMode = owner ? 'text' : 'numeric';
  };
}

function editPersonSheet(d, p) {
  const farms = managedFarms(d);
  const pin = p.secret_kind === 'pin';
  const membership = (farmId) => p.farms.find((f) => f.farm_id === farmId)?.role || '';
  formSheet(
    p.name,
    `<label class="field"><span>${esc(pin ? t('people.newPin') : t('people.newPassword'))}</span><input class="input" name="secret" type="text" autocomplete="off" ${pin ? 'inputmode="numeric"' : ''}>
     <small class="hint">${esc(t('people.resetHint'))}</small></label>
     <div class="group-title">${esc(t('people.farms'))}</div>
     ${farms
       .map(
         (f) => `<label class="field"><span>${esc(f.name)}</span><select class="input" name="farm:${esc(f.id)}">
           <option value="">${esc(t('people.noAccess'))}</option>${roleOptions(membership(f.id))}</select></label>`
       )
       .join('')}`,
    t('common.save'),
    async (f) => {
      if (f.secret) await apiPatch(`/api/people/${p.id}`, { secret: f.secret });
      for (const farm of farms) {
        const want = f[`farm:${farm.id}`];
        if (want === membership(farm.id)) continue;
        if (want) await request('PUT', `/api/people/${p.id}/farms/${farm.id}`, { body: { role: want } });
        else await request('DELETE', `/api/people/${p.id}/farms/${farm.id}`);
      }
      closeSheet();
      toast(t('people.updated', { name: p.name }));
      syncNow();
    }
  );
}
