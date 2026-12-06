// Sites and housings: the farm site by site (zones inside the farm), then housing by
// housing (henhouses, pens…), with the heads present against the places, what lives in
// it, and the figures of the last 30 days. The site chips are shared with the Animals tab.
import { esc, icon } from '../ui/dom.js';
import { setChrome } from '../ui/shell.js';
import { t } from '../i18n.js';
import { today, formatNumber, formatMoney } from '../format.js';
import { addDays } from '../../shared/livestock.js';
import { housingReport } from '../../shared/sites.js';
import { ui } from './animals.js';
import { canSetUp } from './settings.js';

const PERIOD_DAYS = 30;

// The figures of a site or a housing, as short bits (only those that say something).
function figures(s) {
  return [
    s.deaths ? t('sites.deaths', { n: formatNumber(s.deaths) }) : null,
    s.eggs ? t('sites.eggs', { n: formatNumber(s.eggs) }) : null,
    s.feedKg ? t('sites.feed', { n: formatNumber(s.feedKg) }) : null,
    s.sold ? t('sites.sold', { n: formatMoney(s.sold) }) : null,
  ].filter(Boolean);
}

// What lives in a housing: batch codes and animal tags, as links.
const occupants = (s) =>
  [...s.batches.map((b) => `<a href="#/batch/${esc(b.id)}">${esc(b.code)}</a>`), ...s.animals.map((a) => `<a href="#/animal/${esc(a.id)}">${esc(a.tag)}</a>`)].join(', ');

function housingRow(h) {
  const kind = h.plot.kind ? t(`enum.${h.plot.kind}`) : '';
  const who = occupants(h);
  const sub = [esc(kind), who || esc(t('sites.emptyHousing')), ...figures(h).map(esc)].filter(Boolean).join(' · ');
  const state = h.over ? `<span class="status refused">${esc(t('sites.over'))}</span>` : h.full ? `<span class="status pending">${esc(t('sites.full'))}</span>` : '';
  return `<div class="row" data-housing="${esc(h.plot.id)}"><span class="label">${esc(h.plot.name)}<small>${sub}</small></span>
    <span class="value"><b>${esc(h.capacity ? t('sites.places', { n: formatNumber(h.heads), max: formatNumber(h.capacity) }) : t('sites.heads', { n: formatNumber(h.heads) }))}</b>${state}</span></div>`;
}

function siteHtml(x) {
  const title = x.site ? x.site.name : t('sites.noSite');
  const tot = x.totals;
  const head = tot.capacity ? t('sites.places', { n: formatNumber(tot.heads), max: formatNumber(tot.capacity) }) : t('sites.heads', { n: formatNumber(tot.heads) });
  return `<div class="group-title" data-site="${esc(x.site?.id || '')}">${esc(title)} · ${esc(head)}</div>
    ${figures(tot).length ? `<p class="hint" style="margin:-4px 4px 8px">${esc(figures(tot).join(' · '))}</p>` : ''}
    <div class="card rows">${x.housings.length ? x.housings.map(housingRow).join('') : `<div class="row"><span class="label"><small>${esc(t('sites.noHousing'))}</small></span></div>`}</div>`;
}

export function sitesView(d, content) {
  setChrome({ title: t('sites.title'), back: true });
  const day = today();
  const from = addDays(day, -(PERIOD_DAYS - 1));
  const farms = ui.farm && d.farms.some((f) => f.id === ui.farm) ? d.farms.filter((f) => f.id === ui.farm) : d.farms;
  const html = farms.map((farm) => {
    const rep = housingReport(d, farm.id, from, day);
    const many = rep.sites.length > 1;
    const shown = rep.sites.filter((x) => !ui.site || x.site?.id === ui.site);
    const chip = (key, label, pressed) => `<button class="chip" data-chip="${esc(key)}" aria-pressed="${pressed}">${esc(label)}</button>`;
    const chips = many
      ? `<div class="chips" role="toolbar">${chip('all', t('sites.all'), !ui.site)}${rep.sites.filter((x) => x.site).map((x) => chip(x.site.id, x.site.name, ui.site === x.site.id)).join('')}</div>`
      : '';
    const empty = !rep.sites.some((x) => x.housings.length);
    const setUp = canSetUp(farm.id) ? `<a class="btn quiet block" style="margin-top:16px" href="#/settings/${esc(farm.id)}/plots">${esc(t('sites.setUp'))}</a>` : '';
    const loose = rep.loose && !ui.site
      ? `<div class="group-title">${esc(t('sites.loose'))} · ${esc(t('sites.heads', { n: formatNumber(rep.loose.heads) }))}</div>
        <div class="card rows"><div class="row"><span class="label"><small>${[occupants(rep.loose), ...figures(rep.loose).map(esc)].filter(Boolean).join(' · ')}</small></span></div></div>`
      : '';
    return `${farms.length > 1 ? `<h2 class="section">${esc(farm.name)}</h2>` : ''}
      ${chips}
      ${empty ? `<div class="empty">${icon('farm')}<strong>${esc(t('sites.emptyTitle'))}</strong>${esc(t('sites.emptyText'))}</div>` : `<p class="hint" style="margin:0 4px 12px">${esc(t('sites.period'))}</p>${shown.map(siteHtml).join('')}${loose}`}
      ${setUp}`;
  });
  content.innerHTML = html.join('');
  content.onclick = (e) => {
    const c = e.target.closest('[data-chip]');
    if (!c) return;
    ui.site = c.dataset.chip === 'all' || ui.site === c.dataset.chip ? null : c.dataset.chip;
    sitesView(d, content);
  };
}
