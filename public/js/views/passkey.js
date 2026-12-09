// Sign-in with the fingerprint: the row in Compte > Sécurité, its sheet, and the button
// on the sign-in screen. The work is in auth.js (enablePasskey, signInWithPasskey).
import { $, esc, icon } from '../ui/dom.js';
import { openSheet, closeSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t, errorText } from '../i18n.js';
import { currentUser, localPasskeys, passkeySupported, enablePasskey, disablePasskey, signInWithPasskey } from '../auth.js';
import { isOnline } from '../api.js';

const onHere = async () => {
  const me = currentUser();
  return !!me && (await localPasskeys()).some((p) => p.userId === me.id);
};

// The row in Compte > Sécurité; empty when this phone can't read a fingerprint.
export async function passkeyRowHtml() {
  if (!(await passkeySupported())) return '';
  const on = await onHere();
  return `<button class="row" data-passkey>${icon('user')}<span class="label">${esc(t('passkey.title'))}<small>${esc(t(on ? 'passkey.onHere' : 'passkey.offHere'))}</small></span>${icon('chev')}</button>`;
}

export function wirePasskey(root, rerender) {
  const row = $('[data-passkey]', root);
  if (row) row.onclick = () => passkeySheet(rerender);
}

async function passkeySheet(rerender) {
  const on = await onHere();
  openSheet(
    `<h3>${esc(t('passkey.title'))}</h3>
     <p class="hint" style="margin-top:-8px">${esc(t('passkey.explain'))}</p>
     <p class="callout">${esc(t('passkey.shared'))}</p>
     <p class="hint">${esc(t('passkey.private'))}</p>
     <p class="form-error hidden" role="alert"></p>
     ${
       on
         ? `<button class="btn danger block" type="button" data-pk-off>${esc(t('passkey.turnOff'))}</button>`
         : `<button class="btn primary block" type="button" data-pk-on>${esc(t('passkey.turnOn'))}</button><small class="hint">${esc(t('common.needsConnection'))}</small>`
     }
     <button class="btn quiet block" type="button" style="margin-top:8px" data-pk-close>${esc(t('common.close'))}</button>`,
    (sh) => {
      $('[data-pk-close]', sh).onclick = () => closeSheet();
      const err = $('.form-error', sh);
      const run = (btn, fn, done) => {
        if (!btn) return;
        btn.onclick = async () => {
          err.classList.add('hidden');
          btn.disabled = true;
          try {
            await fn();
            closeSheet();
            toast(t(done));
            rerender();
          } catch (e) {
            err.textContent = errorText(e);
            err.classList.remove('hidden');
            btn.disabled = false;
          }
        };
      };
      run(
        $('[data-pk-on]', sh),
        () => {
          if (!isOnline()) throw Object.assign(new Error('offline'), { code: 'offline' });
          return enablePasskey(t('passkey.label', { date: new Date().toLocaleDateString('fr-FR') }));
        },
        'passkey.turnedOn'
      );
      run($('[data-pk-off]', sh), () => disablePasskey(currentUser().id), 'passkey.turnedOff');
    }
  );
}

// The sign-in screen: a button above the form when this phone holds a passkey.
export async function passkeySignInHtml() {
  if (!(await localPasskeys()).length || !(await passkeySupported())) return '';
  return `<button class="btn block passkey-btn" type="button" data-passkey-signin>${icon('user')}<span>${esc(t('passkey.signIn'))}</span></button>
    <div class="or"><span>${esc(t('passkey.orCode'))}</span></div>`;
}

export function wirePasskeySignIn(root, onSignedIn, showError) {
  const btn = $('[data-passkey-signin]', root);
  if (!btn) return;
  btn.onclick = async () => {
    btn.disabled = true;
    try {
      const r = await signInWithPasskey();
      if (r.offline) toast(t('auth.signedInOffline'));
      onSignedIn();
    } catch (e) {
      showError(errorText(e));
      btn.disabled = false;
    }
  };
}
