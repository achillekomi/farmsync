// Photos of a record: tiles, taking or adding one, showing and opening them. Bytes are
// kept on the phone until uploaded; others' photos are fetched only when the record is
// opened, and only online.
import { $$, esc, icon } from './dom.js';
import { toast } from './toast.js';
import { t, errorText } from '../i18n.js';
import { formatBytes } from '../format.js';
import { byCreated } from '../data.js';
import { roleOn } from '../auth.js';
import { mutate, uuid } from '../sync.js';
import { prepareFile, storeBlob, localUrl, downloadFile, evictCache } from '../files.js';
import { isOnline } from '../api.js';
import { can } from '../../shared/tables.js';

export function photosHtml(d, table, id, farmId) {
  const atts = d.attachments.filter((a) => a.parent_table === table && a.parent_id === id).sort(byCreated);
  const canAdd = can('attachments', roleOn(farmId), 'create');
  if (!atts.length && !canAdd) return '';
  return `<div class="group-title">${esc(t('photos.title'))}</div>
    <div class="files">
      ${atts
        .map(
          (a) => `<button class="tile" data-att="${esc(a.id)}" data-img="${a.mime.startsWith('image/') ? 1 : ''}">
            ${a.mime.startsWith('image/') ? icon('camera') : icon('file')}<span class="fname">${esc(a.name)}</span>
            ${!a.uploaded ? `<span class="badge">${esc(t('common.notSentBadge'))}</span>` : ''}</button>`
        )
        .join('')}
      ${
        canAdd
          ? `<label class="tile add">${icon('camera')}${esc(t('photos.take'))}<input type="file" accept="image/*" capture="environment" class="hidden" data-upload="camera"></label>
             <label class="tile add">${icon('clip')}${esc(t('photos.add'))}<input type="file" multiple class="hidden" data-upload="file"></label>`
          : ''
      }
    </div>`;
}

export function wirePhotos(d, el, table, record) {
  $$('[data-upload]', el).forEach((inp) => (inp.onchange = () => addPhotos(table, record, [...inp.files], inp)));
  $$('[data-att]', el).forEach((b) => (b.onclick = () => openAttachment(d.attachments.find((a) => a.id === b.dataset.att))));
  hydrateTiles(d, el);
}

// Stores files (compressed photos) for a record; returns how many were saved.
// `fields` adds columns to each attachment (e.g. which photo of a feed exit it is).
export async function addPhotos(table, record, files, input, fields = {}) {
  if (input) input.value = '';
  let n = 0;
  for (const file of files) {
    try {
      const p = await prepareFile(file);
      const id = uuid();
      await storeBlob(id, p.blob, true); // pinned until uploaded
      await mutate('attachments', id, {
        farm_id: record.farm_id, parent_table: table, parent_id: record.id, name: p.name, mime: p.mime, size: p.blob.size, width: p.width, height: p.height, ...fields,
      });
      toast(t('photos.saved', { size: formatBytes(p.blob.size) }));
      n++;
    } catch (e) {
      toast(errorText(e));
    }
  }
  evictCache();
  return n;
}

// Opening a record is the signal to fetch its photos; other photos stay on the server.
async function hydrateTiles(d, el) {
  for (const tile of $$('.tile[data-att]', el)) {
    const att = d.attachments.find((a) => a.id === tile.dataset.att);
    if (!att || !tile.dataset.img || tile.querySelector('img')) continue;
    let url = await localUrl(att.id);
    if (!url && att.uploaded && isOnline()) url = await downloadFile(att).catch(() => null);
    if (!tile.isConnected) return;
    if (url) {
      const img = new Image();
      img.alt = att.name;
      img.src = url;
      tile.prepend(img);
    } else if (!att.uploaded) {
      tile.querySelector('.fname').textContent = t('photos.otherPhone');
    } else {
      tile.innerHTML = `${icon('cloudOff')}<span class="fname">${esc(t('photos.whenOnline'))}</span>`;
    }
  }
}

async function openAttachment(att) {
  if (!att) return;
  let url = await localUrl(att.id);
  if (!url) {
    if (!att.uploaded) return toast(t('photos.notSentYet'));
    if (!isOnline()) return toast(t('photos.connect'));
    toast(t('photos.downloading'));
    url = await downloadFile(att).catch((e) => (toast(errorText(e)), null));
    if (!url) return;
  }
  if (att.mime.startsWith('image/')) {
    const v = document.createElement('div');
    v.className = 'viewer';
    v.innerHTML = `<img alt="${esc(att.name)}" src="${url}"><button class="icon-btn" aria-label="${esc(t('common.close'))}">${icon('x')}</button>`;
    v.onclick = () => v.remove();
    document.body.append(v);
  } else {
    const a = document.createElement('a');
    a.href = url;
    a.download = att.name;
    a.click();
  }
}

// One proof photo taken in a form before the record exists (a loss, broken eggs): the
// slot's html, and its wiring, which keeps the last photo in `held.file`. `label` and
// `hint` are texts. The photo is added with addPhotos once the record is saved.
export function proofHtml(label, hint, hidden = false) {
  return `<div data-proofbox${hidden ? ' class="hidden"' : ''}><div class="files photo-pair"><label class="tile add photo-slot" data-kind="proof">${icon('camera')}<span>${esc(label)}</span><input type="file" accept="image/*" capture="environment" class="hidden" data-proof></label></div><p class="hint" style="margin:6px 4px 14px">${esc(hint)}</p></div>`;
}
export function wireProof(sh, held, label) {
  const slot = sh.querySelector('[data-kind=proof]');
  const inp = sh.querySelector('[data-proof]');
  if (!slot || !inp) return;
  const show = () => {
    slot.classList.toggle('done', !!held.file);
    slot.querySelector('img')?.remove();
    if (held.file) {
      const img = new Image();
      img.alt = label;
      img.src = URL.createObjectURL(held.file);
      slot.prepend(img);
    }
  };
  inp.onchange = () => {
    if (inp.files[0]) held.file = inp.files[0];
    inp.value = '';
    sh.querySelector('.form-error')?.classList.add('hidden');
    show();
  };
  show();
}
