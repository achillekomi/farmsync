// One toast at a time. When hidden it never captures taps (pointer-events: none in CSS).
import { $ } from './dom.js';

let timer;
export function toast(msg, onTap) {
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
  timer = setTimeout(() => el.classList.remove('show'), onTap ? 10000 : 3200);
}
