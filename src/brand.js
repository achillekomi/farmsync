// The app's displayed name per address: a farm's own sub-domain shows the farm's
// name (sepopo.efermes.com → "SEPOPO Farm") on the home-screen icon, the tab and the
// install prompt. The map is the Worker variable APP_NAMES (wrangler.toml); any other
// address keeps "FarmSync". Technical names (Worker, D1, IndexedDB) never change.

const DEFAULT_NAME = 'FarmSync';

export function appName(env, host) {
  let names = env.APP_NAMES || {};
  if (typeof names === 'string') {
    try {
      names = JSON.parse(names);
    } catch {
      names = {};
    }
  }
  const name = names[String(host || '').toLowerCase()];
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 40) : DEFAULT_NAME;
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
    // Home-screen label: at most 12 characters, without spaces nor a cut-off "&" at the end.
    m.short_name = name.length > 12 ? name.replace(/\s+/g, '').slice(0, 12).replace(/[^\p{L}\p{N}]+$/u, '') : name;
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
