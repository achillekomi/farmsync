// Sign-in, first-admin setup, and the "sign in to keep syncing" sheet.
import { $, esc, icon, farmLogo } from '../ui/dom.js';
import { toast } from '../ui/toast.js';
import { formSheet, closeSheet } from '../ui/sheet.js';
import { t, errorText, applyLanguage } from '../i18n.js';
import { signIn, setup, checkSetup, currentUser } from '../auth.js';
import { stopSync, resumeAfterReauth } from '../sync.js';

export async function showAuth(onSignedIn, message) {
  stopSync();
  applyLanguage(null);
  let needsSetup = false;
  let needsCode = false;
  // On a farm's own address, the server says which country code is added to a number
  // typed without it; kept for the next sign-in without network.
  let phoneCode = localStorage.getItem('phoneCode');
  // Always ask the server (navigator.onLine can be wrong); offline, this simply fails.
  try {
    const st = await checkSetup();
    ({ needsSetup, needsCode } = st);
    phoneCode = st.phoneCode || null;
    if (phoneCode) localStorage.setItem('phoneCode', phoneCode);
    else localStorage.removeItem('phoneCode');
  } catch {}
  const phoneHint = phoneCode ? t('auth.phoneHintCode', { code: `+${phoneCode}` }) : t('auth.phoneHint');
  const app = $('#app');
  app.innerHTML = `<div class="auth">
    ${farmLogo() ? `<div class="mark logo"><img src="${esc(farmLogo())}" alt=""></div><p class="farm-name">${esc(document.title)}</p>` : `<div class="mark">${icon('farm')}</div>`}
    <h2>${esc(needsSetup ? t('auth.setupTitle') : t('auth.signInTitle'))}</h2>
    <p class="lead">${esc(needsSetup ? t('auth.setupLead') : t('auth.signInLead'))}</p>
    <form novalidate>
      ${needsSetup ? `<label class="field"><span>${esc(t('auth.yourName'))}</span><input class="input" name="name" autocomplete="name" required></label>` : ''}
      <label class="field"><span>${esc(needsSetup ? t('auth.email') : t('auth.identifier'))}</span>
        <input class="input" name="identifier" autocomplete="username" ${needsSetup ? 'type="email" inputmode="email"' : 'inputmode="email"'} required>
        ${needsSetup ? '' : `<small class="hint">${esc(phoneHint)}</small>`}</label>
      <label class="field"><span>${esc(needsSetup ? t('auth.password') : t('auth.secret'))}</span>
        <input class="input" name="secret" type="password" autocomplete="${needsSetup ? 'new-password' : 'current-password'}" required></label>
      ${needsSetup ? `<small class="hint">${esc(t('auth.passwordHint'))}</small>` : ''}
      ${needsSetup && needsCode ? `<label class="field"><span>${esc(t('auth.setupCode'))}</span><input class="input" name="setup_code" autocomplete="off" required></label>` : ''}
      <p class="form-error ${message ? '' : 'hidden'}" role="alert">${esc(message || '')}</p>
      <button class="btn primary block" type="submit">${esc(needsSetup ? t('auth.createAccount') : t('auth.signIn'))}</button>
    </form></div>`;
  const form = $('form', app);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    const btn = $('button', form);
    const err = $('.form-error', form);
    btn.disabled = true;
    err.classList.add('hidden');
    try {
      if (needsSetup) await setup({ name: f.name.trim(), email: f.identifier.trim(), password: f.secret, setup_code: f.setup_code });
      else {
        const r = await signIn(f.identifier, f.secret);
        if (r.offline) toast(t('auth.signedInOffline'));
      }
      onSignedIn();
    } catch (ex) {
      err.textContent = errorText(ex);
      err.classList.remove('hidden');
      btn.disabled = false;
    }
  };
}

// Session expired while working: keep everything, ask for the secret again.
let reauthOpen = false;
export function openReauth(onSignOut) {
  if (reauthOpen || document.querySelector('[data-unsent-sheet]')) return;
  reauthOpen = true;
  const me = currentUser();
  const identifier = me.phone || me.email;
  const sh = formSheet(
    t('auth.reauthTitle'),
    `<p class="hint" style="margin-top:-8px">${esc(t('auth.reauthLead'))}</p>
     <input type="text" name="username" autocomplete="username" value="${esc(identifier)}" hidden>
     <label class="field"><span>${esc(t('auth.secretFor', { who: identifier }))}</span><input class="input" type="password" name="secret" autocomplete="current-password"></label>`,
    t('auth.signIn'),
    async (f) => {
      const r = await signIn(identifier, f.secret);
      if (r.offline) throw Object.assign(new Error('No connection'), { code: 'offline' });
      reauthOpen = false;
      closeSheet();
      resumeAfterReauth();
      toast(t('auth.signedInSyncing'));
    },
    // The way out when signing in is impossible (e.g. access was turned off).
    `<button class="btn quiet block" type="button" style="margin-top:8px" id="reauth-out">${esc(t('auth.signOutInstead'))}</button>`
  );
  $('#reauth-out', sh).onclick = onSignOut;
  const mo = new MutationObserver(() => {
    if (!sh.isConnected) (reauthOpen = false), mo.disconnect();
  });
  mo.observe(document.body, { childList: true });
}
