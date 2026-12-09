// « Mon profil »: each person adds their photo and corrects their name (owner's choice,
// 09/12/2026). Phone and e-mail stay with the owner (« Personnes et accès »): they are
// how people sign in. Online, like changing one's code; the photo then reaches the
// phones of the person's farms with their name.
import { $, esc, avatarHtml } from '../ui/dom.js';
import { formSheet, closeSheet } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { t } from '../i18n.js';
import { apiPatch, isOnline } from '../api.js';
import { currentUser, updateSession } from '../auth.js';
import { PROFILE_PHOTO_MAX } from '../../shared/validate.js';

const SIDE = 160;

// A square JPEG of the middle of the picture, small enough for the profile.
async function squarePhoto(file) {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  canvas.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, SIDE, SIDE);
  bmp.close?.();
  for (const q of [0.82, 0.7, 0.55, 0.4]) {
    const url = canvas.toDataURL('image/jpeg', q);
    if (url.length <= PROFILE_PHOTO_MAX) return url;
  }
  throw Object.assign(new Error('Photo too large'), { code: 'bad_photo' });
}

export function profileSheet(rerender) {
  if (!isOnline()) return toast(t('err.offline'));
  const me = currentUser();
  let photo = me.photo || null;
  const sh = formSheet(
    t('profile.title'),
    `<div class="profile-photo">
       <div data-preview>${avatarHtml({ name: me.name, photo }, 'xl')}</div>
       <label class="btn quiet"><input type="file" accept="image/*" hidden data-photo-file>${esc(t('profile.choosePhoto'))}</label>
       <button class="btn quiet ${photo ? '' : 'hidden'}" type="button" data-photo-remove>${esc(t('profile.removePhoto'))}</button>
     </div>
     <small class="hint">${esc(t('profile.photoHint'))}</small>
     <label class="field"><span>${esc(t('profile.name'))}</span><input class="input" name="name" value="${esc(me.name)}" maxlength="80" autocomplete="name"></label>
     <small class="hint">${esc(t('profile.contactHint'))}</small>`,
    t('common.save'),
    async (f) => {
      const body = { name: f.name.trim() };
      if (photo !== (me.photo || null)) body.photo = photo;
      const r = await apiPatch('/api/auth/me', body);
      await updateSession({ user: r.user });
      closeSheet();
      toast(t('profile.saved'));
      rerender();
    }
  );
  const show = () => {
    $('[data-preview]', sh).innerHTML = avatarHtml({ name: me.name, photo }, 'xl');
    $('[data-photo-remove]', sh).classList.toggle('hidden', !photo);
  };
  $('[data-photo-file]', sh).onchange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      photo = await squarePhoto(file);
      show();
    } catch {
      toast(t('err.bad_photo'));
    }
  };
  $('[data-photo-remove]', sh).onclick = () => ((photo = null), show());
}
