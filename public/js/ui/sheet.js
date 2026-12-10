// Bottom sheets: every form lives in one, outside the re-rendered page, so a
// background sync never wipes what someone is typing.
import { $, esc, icon } from './dom.js';
import { errorText } from '../i18n.js';

let current = null;

export function openSheet(html, onMount) {
  closeSheet(true);
  const bd = document.createElement('div');
  bd.className = 'backdrop';
  const sh = document.createElement('div');
  sh.className = 'sheet';
  sh.setAttribute('role', 'dialog');
  sh.setAttribute('aria-modal', 'true');
  sh.innerHTML = `<div class="grab"></div>${html}`;
  document.body.append(bd, sh);
  requestAnimationFrame(() => {
    bd.classList.add('open');
    sh.classList.add('open');
  });
  bd.onclick = () => closeSheet();
  current = { bd, sh };
  onMount?.(sh);
  setTimeout(() => sh.querySelector('input:not([type=hidden]):not([type=checkbox]):not([type=file]), textarea')?.focus(), 280);
  return sh;
}

export function closeSheet(instant) {
  if (!current) return;
  const { bd, sh } = current;
  current = null;
  if (instant) return bd.remove(), sh.remove();
  bd.classList.remove('open');
  sh.classList.remove('open');
  setTimeout(() => (bd.remove(), sh.remove()), 260);
}
export const sheetOpen = () => !!current;
addEventListener('keydown', (e) => e.key === 'Escape' && closeSheet());

// A sheet with a form. onSubmit gets the form values; a thrown error is shown in the sheet.
export function formSheet(title, fields, submitLabel, onSubmit, extra = '') {
  return openSheet(
    `<h3>${esc(title)}</h3><form novalidate>${fields}<p class="form-error hidden" role="alert"></p>
     <button class="btn primary block" type="submit">${esc(submitLabel)}</button>${extra}</form>`,
    (sh) => {
      const form = $('form', sh);
      form.addEventListener('click', (e) => {
        const b = e.target.closest('[data-clear-date]');
        if (!b) return;
        e.preventDefault();
        const input = b.parentElement.querySelector('input');
        input.value = '';
        input.dispatchEvent(new Event('change', { bubbles: true }));
        b.hidden = true;
      });
      form.onsubmit = async (e) => {
        e.preventDefault();
        const btn = $('button[type=submit]', form);
        const err = $('.form-error', form);
        btn.disabled = true;
        err.classList.add('hidden');
        try {
          await onSubmit(Object.fromEntries(new FormData(form)), sh);
        } catch (ex) {
          err.textContent = errorText(ex);
          err.classList.remove('hidden');
        } finally {
          btn.disabled = false;
        }
      };
    }
  );
}

// A list of choices; onPick receives the chosen value.
export function pickSheet(title, options, currentValue, onPick) {
  return openSheet(
    `<h3>${esc(title)}</h3><div class="card rows">${options
      .map(([v, label]) => `<button class="row" data-v="${esc(v)}"><span class="label">${esc(label)}</span>${v === (currentValue ?? '') ? icon('check') : ''}</button>`)
      .join('')}</div>`,
    (sh) => sh.querySelectorAll('[data-v]').forEach((b) => (b.onclick = () => onPick(b.dataset.v)))
  );
}

// Two-step confirmation for something that can't be undone.
export function confirmSheet(title, text, okLabel, onOk, cancelLabel) {
  return openSheet(
    `<h3>${esc(title)}</h3><p class="hint" style="margin-top:-8px">${esc(text)}</p>
     <button class="btn danger block" data-ok>${esc(okLabel)}</button>
     <button class="btn quiet block" style="margin-top:8px" data-cancel>${esc(cancelLabel)}</button>`,
    (sh) => {
      $('[data-cancel]', sh).onclick = () => closeSheet();
      $('[data-ok]', sh).onclick = async () => {
        await onOk();
        closeSheet();
      };
    }
  );
}
