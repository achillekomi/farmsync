// The app's displayed name per address: a farm's own sub-domain shows the farm's
// name (sepopo.efermes.com → "SEPOPO Farm") on the home-screen icon, the tab and the
// install prompt. The map is the Worker variable APP_NAMES (wrangler.toml); any other
// address keeps "FarmSync". Technical names (Worker, D1, IndexedDB) never change.

const DEFAULT_NAME = 'FarmSync';

// A map variable of wrangler.toml (an object, or JSON text from `--var`).
function hostMap(value) {
  if (typeof value !== 'string') return value || {};
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

export function appName(env, host) {
  const name = hostMap(env.APP_NAMES)[String(host || '').toLowerCase()];
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : DEFAULT_NAME;
}

// Home-screen label: at most 12 characters. The one chosen in APP_SHORT_NAMES when the
// address has one (« Moundi »), else the name without spaces nor a cut-off "&" at the end.
export function appShortName(env, host, name = appName(env, host)) {
  const chosen = hostMap(env.APP_SHORT_NAMES)[String(host || '').toLowerCase()];
  if (typeof chosen === 'string' && chosen.trim()) return chosen.trim().slice(0, 12);
  return name.length > 12 ? name.replace(/\s+/g, '').slice(0, 12).replace(/[^\p{L}\p{N}]+$/u, '') : name;
}

// The farm's own logo per address: the folder of public/icons/<folder>/ named in the
// Worker variable APP_LOGOS (« moundi »), with logo.png (the emblem, transparent),
// icon-192.png, icon-512.png and icon-maskable-512.png. Null: the FarmSync icons.
export function appLogo(env, host) {
  const dir = hostMap(env.APP_LOGOS)[String(host || '').toLowerCase()];
  return typeof dir === 'string' && /^[a-z0-9-]{1,40}$/.test(dir) ? `/icons/${dir}` : null;
}

// The page and the manifest with the address's name and logo; everything else as stored.
export async function brandedAsset(req, env, url) {
  const name = appName(env, url.hostname);
  const logo = appLogo(env, url.hostname);
  // Only the page and the manifest change with the address.
  const page = url.pathname === '/' || url.pathname.endsWith('.html') || url.pathname === '/manifest.webmanifest';
  if ((name === DEFAULT_NAME && !logo) || !page) return env.ASSETS.fetch(req);
  // The stored file's ETag doesn't say which name or logo went into the page: a phone
  // that has the page from before a new logo would get "304, keep yours". So the asset
  // is always read whole, and the branded copy goes out without the file's ETag.
  const plain = new Request(req);
  plain.headers.delete('if-none-match');
  plain.headers.delete('if-modified-since');
  const res = await env.ASSETS.fetch(plain);
  if (!res.ok) return res;
  const type = res.headers.get('content-type') || '';
  if (url.pathname === '/manifest.webmanifest') {
    const m = await res.json();
    m.name = name;
    m.short_name = appShortName(env, url.hostname, name);
    if (logo) m.icons = m.icons.map((i) => ({ ...i, src: i.src.replace(/^\/icons\//, `${logo}/`) }));
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    headers.delete('etag');
    return new Response(JSON.stringify(m), { status: res.status, headers });
  }
  if (type.includes('text/html')) {
    let html = new HTMLRewriter()
      .on('title', { element: (e) => e.setInnerContent(name) })
      .on('meta[name="apple-mobile-web-app-title"]', { element: (e) => e.setAttribute('content', name) });
    // The app shows the logo (login, header) when <html> names it.
    if (logo)
      html = html
        .on('html', { element: (e) => e.setAttribute('data-logo', `${logo}/logo.png`) })
        .on('link[rel="icon"]', { element: (e) => (e.setAttribute('href', `${logo}/icon-192.png`), e.setAttribute('type', 'image/png')) })
        .on('link[rel="apple-touch-icon"]', { element: (e) => e.setAttribute('href', `${logo}/icon-192.png`) });
    const out = html.transform(res);
    const headers = new Headers(out.headers);
    headers.delete('etag');
    return new Response(out.body, { status: out.status, headers });
  }
  return res;
}
