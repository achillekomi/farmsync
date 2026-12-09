// The app's displayed name per address (src/brand.js).
import { describe, it, expect } from 'vitest';
import { env, exports } from 'cloudflare:workers';
import { appName } from '../../src/brand.js';

describe('App name per address', () => {
  it('a farm address shows the farm’s name; others keep FarmSync', () => {
    expect(appName(env, 'sepopo.efermes.com')).toBe('SEPOPO Farm');
    expect(appName(env, 'SEPOPO.efermes.com')).toBe('SEPOPO Farm');
    expect(appName(env, 'pama.efermes.com')).toBe('Ferme PAMÂ');
    expect(appName(env, 'coco.efermes.com')).toBe('HANCHIA COCO & Associés');
    expect(appName(env, 'erma.efermes.com')).toBe('ERMA Ferme');
    expect(appName(env, 'moundi.efermes.com')).toBe("Terre d'Evasion Moundi");
    expect(appName(env, 'farmsync.achille2000.workers.dev')).toBe('FarmSync');
    expect(appName({}, 'sepopo.efermes.com')).toBe('FarmSync');
    expect(appName({ APP_NAMES: 'not json' }, 'x')).toBe('FarmSync');
  });

  it('the page and the manifest carry the name of the address', async () => {
    const page = await exports.default.fetch('https://sepopo.efermes.com/');
    const html = await page.text();
    expect(html).toContain('<title>SEPOPO Farm</title>');
    expect(html).toContain('content="SEPOPO Farm"');
    const m = await (await exports.default.fetch('https://sepopo.efermes.com/manifest.webmanifest')).json();
    expect(m.name).toBe('SEPOPO Farm');
    expect(m.short_name).toBe('SEPOPO Farm');
    expect(m.start_url).toBe('/#/today');
    const coco = await (await exports.default.fetch('https://coco.efermes.com/manifest.webmanifest')).json();
    expect(coco.name).toBe('HANCHIA COCO & Associés');
    expect(coco.short_name).toBe('HANCHIACOCO');
    const cocoPage = await (await exports.default.fetch('https://coco.efermes.com/')).text();
    expect(cocoPage).toContain('<title>HANCHIA COCO &amp; Associés</title>');
    const erma = await (await exports.default.fetch('https://erma.efermes.com/manifest.webmanifest')).json();
    expect(erma.name).toBe('ERMA Ferme');
    expect(erma.short_name).toBe('ERMA Ferme');
    const moundi = await (await exports.default.fetch('https://moundi.efermes.com/manifest.webmanifest')).json();
    expect(moundi.name).toBe("Terre d'Evasion Moundi");
    expect(moundi.short_name).toBe('Moundi');
    // Moundi's own logo: on the page (login, header, tab icon) and the installed icon.
    expect(moundi.icons.map((i) => i.src)).toEqual(['/icons/moundi/icon-192.png', '/icons/moundi/icon-512.png', '/icons/moundi/icon-maskable-512.png']);
    const moundiPage = await (await exports.default.fetch('https://moundi.efermes.com/')).text();
    expect(moundiPage).toContain('data-logo="/icons/moundi/logo.png"');
    expect(moundiPage).toContain('href="/icons/moundi/icon-192.png"');
    for (const f of ['logo.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png']) {
      const r = await exports.default.fetch(`https://moundi.efermes.com/icons/moundi/${f}`);
      expect(r.status).toBe(200);
      await r.arrayBuffer();
    }
    // A phone holding the page from before the logo asks "changed since?": it gets the
    // branded page again, never "304, keep yours".
    const tag = (await exports.default.fetch('https://farm.test/')).headers.get('etag');
    if (tag) {
      const again = await exports.default.fetch('https://moundi.efermes.com/', { headers: { 'if-none-match': tag } });
      expect(again.status).toBe(200);
      expect(await again.text()).toContain('data-logo');
    }
    // The other farms keep the FarmSync icons and no logo.
    expect(m.icons[0].src).toBe('/icons/icon-192.png');
    expect(html).not.toContain('data-logo');
    const other = await (await exports.default.fetch('https://farm.test/')).text();
    expect(other).toContain('<title>FarmSync</title>');
  });
});
