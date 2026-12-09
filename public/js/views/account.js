// Account: profile, language, sync, storage, password or PIN, people, sign out.
import { $, $$, esc, icon, avatarHtml } from '../ui/dom.js';
import { profileSheet } from './profile.js';
import { canSetUp } from './settings.js';
import { setChrome, syncSectionHtml, wireSync } from '../ui/shell.js';
import { formSheet, closeSheet, openSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t, errorText, LANG_NAMES, getLang, applyLanguage, farmLangs } from '../i18n.js';
import { formatBytes, formatDate, formatMoney } from '../format.js';
import { currentUser, isAdmin, signOut, changeSecret, setLanguage } from '../auth.js';
import { syncState, syncNow, refusedChanges, clearRefused } from '../sync.js';
import { cacheStats, clearCache } from '../files.js';
import { isOnline } from '../api.js';
import { peopleSheet } from './people.js';
import { openReports } from './reports.js';
import { legalSectionHtml, wireLegal } from './legal.js';
import { passkeyRowHtml, wirePasskey } from './passkey.js';

export async function accountView(d, content, isCurrent, rerender, onSignedOut) {
  const me = currentUser();
  setChrome({ title: t('nav.account'), tab: 'me' });
  const [est, cache, refused, passkeyRow] = await Promise.all([navigator.storage?.estimate?.().catch(() => null), cacheStats(), refusedChanges(), passkeyRowHtml()]);
  if (!isCurrent()) return;
  const roles = isAdmin()
    ? [t('role.admin')]
    : me.farms.map((f) => `${t(`role.${f.role}`)}, ${d.farmMap.get(f.farm_id)?.name || t('account.farmNotSynced')}`);
  const manages = isAdmin() || me.farms.some((f) => f.role === 'owner');
  const lang = getLang();
  content.innerHTML = `
    <div style="display:flex;gap:14px;align-items:center;margin:8px 0 20px">
      <button class="avatar-btn" type="button" data-profile aria-label="${esc(t('profile.title'))}">${avatarHtml(me, 'lg')}<span class="avatar-edit">${icon('edit')}</span></button>
      <div><div style="font-size:20px;font-weight:700">${esc(me.name)}</div>
      ${roles.map((r) => `<div class="hint">${esc(r)}</div>`).join('')}
      <div class="hint">${esc(me.phone || me.email || '')}</div>
      <button class="link-btn" type="button" data-profile>${esc(t('profile.edit'))}</button></div>
    </div>
    <div class="group-title">${esc(t('account.language'))}</div>
    <div class="segmented" role="group" aria-label="${esc(t('account.language'))}">
      ${farmLangs(d.farms).map((k) => [k, LANG_NAMES[k]]).map(([k, v]) => `<button data-lang="${k}" aria-pressed="${lang === k}">${esc(v)}</button>`).join('')}
    </div>
    <div class="group-title">${esc(t('nav.farms'))}</div>
    <div class="card rows">
      ${d.farms.filter((f) => canSetUp(f.id)).map((f) => `<a class="row" href="#/settings/${esc(f.id)}" data-farm-settings>${icon('gear')}<span class="label">${esc(t('account.farmSettings'))}<small>${esc(f.name)}</small></span>${icon('chev')}</a>`).join('')}
      <a class="row" href="#/farms">${icon('farm')}<span class="label">${esc(t('account.farms'))}<small>${esc(t('account.farmsHint'))}</small></span>${icon('chev')}</a>
    </div>
    <div class="group-title">${esc(t('reports.title'))}</div>
    <div class="card rows">
      <a class="row" href="#/reports">${icon('flag')}<span class="label">${esc(manages ? t('reports.title') : t('reports.mine'))}<small>${esc(t('reports.accountHint'))}</small></span>
      ${openReports(d).length ? `<span class="value">${esc(t('reports.openCount', { n: openReports(d).length }))}</span>` : ''}${icon('chev')}</a>
    </div>
    <div class="group-title">${esc(t('sync.title'))}</div>
    <div id="me-sync">${syncSectionHtml()}</div>
    ${refused.length ? refusedHtml(refused) : ''}
    <div class="group-title">${esc(t('account.storage'))}</div>
    <div class="card rows">
      <div class="row"><span class="label">${esc(t('account.used'))}</span><span class="value">${est ? formatBytes(est.usage || 0) : esc(t('account.unknown'))}</span></div>
      <div class="row"><span class="label">${esc(t('account.unsentFiles'))}<small>${esc(t('account.unsentFilesHint'))}</small></span><span class="value">${formatBytes(cache.pendingBytes)}</span></div>
      <div class="row"><span class="label">${esc(t('account.downloaded'))}<small>${esc(t('account.downloadedHint'))}</small></span><span class="value">${formatBytes(cache.cachedBytes)}</span></div>
      <button class="row" data-clear><span class="label" style="color:var(--primary);font-weight:600">${esc(t('account.clearDownloaded'))}</span></button>
    </div>
    <div class="group-title">${esc(t('account.security'))}</div>
    <div class="card rows">
      <button class="row" data-secret><span class="label">${esc(me.secret_kind === 'pin' ? t('account.changePin') : t('account.changePassword'))}<small>${esc(t('common.needsConnection'))}</small></span>${icon('chev')}</button>
      ${passkeyRow}
    </div>
    ${
      manages
        ? `<div class="group-title">${esc(t('people.title'))}</div><div class="card rows">
           <button class="row" data-people>${icon('people')}<span class="label">${esc(t('people.manage'))}<small>${esc(t('common.needsConnection'))}</small></span>${icon('chev')}</button></div>`
        : ''
    }
    ${legalSectionHtml()}
    <button class="btn quiet block" style="margin-top:28px" data-signout>${esc(t('account.signOut'))}</button>`;
  wireSync(content);
  wireLegal(content);
  $$('[data-profile]', content).forEach((b) => (b.onclick = () => profileSheet(() => rerender())));
  wirePasskey(content, () => rerender());
  $$('[data-lang]', content).forEach(
    (b) =>
      (b.onclick = async () => {
        await setLanguage(b.dataset.lang).catch((e) => toast(errorText(e)));
        applyLanguage(b.dataset.lang);
        rerender(true);
      })
  );
  $('[data-clear]', content).onclick = async () => {
    await clearCache();
    toast(t('account.cleared'));
    rerender();
  };
  $('[data-signout]', content).onclick = () => signOutFlow(onSignedOut);
  const clear = $('[data-clear-refused]', content);
  if (clear) clear.onclick = async () => (await clearRefused(), rerender());
  $('[data-secret]', content).onclick = secretSheet;
  const people = $('[data-people]', content);
  if (people) people.onclick = () => peopleSheet(d);
}

// Signing out is refused while this phone holds unsent work. The sheet explains what
// is waiting and offers the one deliberate way out: discard it.
export async function signOutFlow(onSignedOut) {
  const leave = async (discard) => {
    await signOut({ discard });
    closeSheet(true);
    location.hash = '';
    onSignedOut();
  };
  try {
    await leave(false);
  } catch (e) {
    if (!e.unsent) return toast(errorText(e));
    const { changes, files } = e.unsent;
    const blocked = syncState().authRequired;
    openSheet(
      `<div data-unsent-sheet></div><h3>${esc(t('signout.title'))}</h3>
       <p class="hint" style="margin-top:-8px">${esc(t('signout.text', { changes, files }))} ${esc(blocked ? t('signout.blocked') : t('signout.syncFirst'))}</p>
       ${blocked ? '' : `<button class="btn primary block" id="so-sync">${esc(t('sync.now'))}</button>`}
       <button class="btn danger block" style="margin-top:8px" id="so-discard">${esc(t('signout.discard'))}</button>
       <button class="btn quiet block" style="margin-top:8px" id="so-cancel">${esc(t('common.cancel'))}</button>`,
      (sh) => {
        $('#so-cancel', sh).onclick = () => closeSheet();
        const sync = $('#so-sync', sh);
        if (sync)
          sync.onclick = async () => {
            if (!isOnline()) return toast(t('err.offline'));
            sync.disabled = true;
            await syncNow();
            sync.disabled = false;
            signOutFlow(onSignedOut); // signs out if everything went, otherwise shows what is still waiting
          };
        const discard = $('#so-discard', sh);
        let armed = false;
        discard.onclick = async () => {
          if (!armed) {
            armed = true;
            discard.textContent = t('signout.discardConfirm');
            return;
          }
          discard.disabled = true;
          await leave(true).catch((ex) => toast(errorText(ex)));
        };
      }
    );
  }
}

function secretSheet() {
  if (!isOnline()) return toast(t('err.offline'));
  const me = currentUser();
  const pin = me.secret_kind === 'pin';
  formSheet(
    pin ? t('account.changePin') : t('account.changePassword'),
    `<input type="text" name="username" autocomplete="username" value="${esc(me.phone || me.email)}" hidden>
     <label class="field"><span>${esc(pin ? t('account.currentPin') : t('account.currentPassword'))}</span><input class="input" type="password" name="current" autocomplete="current-password" ${pin ? 'inputmode="numeric"' : ''}></label>
     <label class="field"><span>${esc(pin ? t('account.newPin') : t('account.newPassword'))}</span><input class="input" type="password" name="secret" autocomplete="new-password" ${pin ? 'inputmode="numeric" maxlength="6"' : ''}>
     <small class="hint">${esc(pin ? t('account.pinHint') : t('account.passwordHint'))}</small></label>`,
    t('common.save'),
    async (f) => {
      await changeSecret(f.current, f.secret, me.secret_kind);
      closeSheet();
      toast(pin ? t('account.pinChanged') : t('account.passwordChanged'));
    }
  );
}

// Changes the server refused: what was typed, so it can be entered again or reported.
function refusedHtml(list) {
  const summary = (f) =>
    [
      f.date && formatDate(f.date),
      f.quantity != null && String(f.quantity),
      f.count != null && String(f.count),
      f.amount != null && formatMoney(f.amount),
      f.unit_price != null && formatMoney(f.unit_price),
      f.note,
    ]
      .filter(Boolean)
      .join(' · ');
  return `<div class="group-title">${esc(t('refused.title', { n: list.length }))}</div>
    <p class="hint" style="margin:0 4px 8px">${esc(t('refused.hint'))}</p>
    <div class="card rows">
      ${list
        .map(
          (r) => `<div class="row"><span class="label">${esc(t(`table.${r.table}`, null, r.table))}<small>${esc(summary(r.fields || {}))}</small>
            <small class="late">${esc(t(`err.${r.code}`, r.details || {}, r.reason))}</small></span></div>`
        )
        .join('')}
      <button class="row" data-clear-refused><span class="label" style="color:var(--primary);font-weight:600">${esc(t('refused.clear'))}</span></button>
    </div>`;
}
