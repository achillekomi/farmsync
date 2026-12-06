// One toast at a time. When hidden it never captures taps (pointer-events: none in CSS).
import { $ } from './dom.js';

let timer;
// sticky: stays until tapped (used for « a new version is ready »); ms: how long it shows.
export function toast(msg, onTap, { sticky = false, ms = 0 } = {}) {
  let el = $('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = msg;
  el.onclick = onTap || null;
  el.style.cursor = onTap ? 'pointer' : '';
  el.classList.add('show');
  clearTimeout(timer);
  if (!sticky) timer = setTimeout(() => el.classList.remove('show'), ms || (onTap ? 10000 : 3200));
}
