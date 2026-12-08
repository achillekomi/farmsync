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

// The page and the manifest with the address's name; everything else as stored.
export async function brandedAsset(req, env, url) {
  const res = await env.ASSETS.fetch(req);
  const name = appName(env, url.hostname);
  if (name === DEFAULT_NAME || !res.ok) return res;
  const type = res.headers.get('content-type') || '';
  if (url.pathname === '/manifest.webmanifest') {
    const m = await res.json();
    m.name = name;
    m.short_name = appShortName(env, url.hostname, name);
    const headers = new Headers(res.headers);
    headers.delete('content-length');
    headers.delete('etag');
    return new Response(JSON.stringify(m), { status: res.status, headers });
  }
  if (type.includes('text/html')) {
    return new HTMLRewriter()
      .on('title', { element: (e) => e.setInnerContent(name) })
      .on('meta[name="apple-mobile-web-app-title"]', { element: (e) => e.setAttribute('content', name) })
      .transform(res);
  }
  return res;
}
