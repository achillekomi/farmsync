// Three phones: the admin's, the manager's and the owner's. The manager records a death,
// a weighing and a photo offline while the admin changes the same batch; everything
// meets once the manager reconnects. The owner adapts the farm's settings and lists,
// checks a couple of pigs, records the mating and the birth, weighs the broilers
// himself; the manager reports an error offline and the owner corrects it and answers.
// Then the feed: the owner hands over numbered bags, the manager gives feed offline with
// the bag number and two photos, the owner counts the stock, checks the bags and makes
// feed; the control screen shows what does not add up.
import { test, expect } from '@playwright/test';
import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync } from 'node:fs';

const SHOTS = 'test/e2e/screenshots';
mkdirSync(SHOTS, { recursive: true });

// Every credential is random, generated at runtime.
const admin = { name: 'Komi', email: `admin-${randomBytes(3).toString('hex')}@farm.test`, password: randomBytes(9).toString('base64url') };
const owner = { name: 'Toussaint', email: `owner-${randomBytes(3).toString('hex')}@farm.test`, password: randomBytes(9).toString('base64url') };
const localPhone = `9${String(randomInt(0, 1e7)).padStart(7, '0')}`;
const manager = { name: 'Kossi', phone: `${localPhone.slice(0, 2)} ${localPhone.slice(2, 4)} ${localPhone.slice(4, 6)} ${localPhone.slice(6)}`, pin: String(randomInt(1000, 1000000)) };

// A 2000×1500 BMP (9 MB): big enough that the phone must shrink and re-encode it.
function bigImage(w = 2000, h = 1500, name = 'sacs.bmp') {
  const row = w * 3;
  const size = 54 + row * h;
  const b = Buffer.alloc(size);
  b.write('BM', 0);
  b.writeUInt32LE(size, 2);
  b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14);
  b.writeInt32LE(w, 18);
  b.writeInt32LE(h, 22);
  b.writeUInt16LE(1, 26);
  b.writeUInt16LE(24, 28);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const o = 54 + y * row + x * 3;
      b[o] = (x / 8) & 255;
      b[o + 1] = (y / 6) & 255;
      b[o + 2] = 90;
    }
  return { name, mimeType: 'image/bmp', buffer: b };
}

function watch(page, label, errors) {
  page.on('pageerror', (e) => errors.push(`${label} page error: ${e.message}`));
  page.on('console', (m) => {
    // Failed requests while offline (or a refused wrong PIN) are logged by the browser
    // itself; they are expected here and are not errors of the app.
    if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push(`${label} console: ${m.text()}`);
  });
}

async function shot(page, name) {
  // Let screen transitions finish, so the picture shows the screen as a person sees it.
  await page.evaluate(() => Promise.all(document.getAnimations().filter((x) => x.effect?.getTiming().iterations !== Infinity).map((x) => x.finished.catch(() => {}))));
  for (const scheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.screenshot({ path: `${SHOTS}/${name}-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: 'light' });
}

const badge = (page) => page.locator('#sync');
// Waits until local writes are done (their sheet closed) and everything is on the server.
async function synced(page) {
  await expect(page.locator('.sheet.open')).toHaveCount(0);
  await expect(badge(page)).toHaveText('À jour', { timeout: 30000 });
}
const sheet = (page) => page.locator('.sheet.open');
// Go to a tab; from a detail screen (no tab bar) go back first, like a person would.
async function tab(page, name) {
  for (let i = 0; i < 3 && (await page.locator('#tabbar').isHidden()); i++) {
    const before = await page.locator('#title').textContent();
    await page.locator('#back').click();
    // Wait for the screen behind to be drawn before looking at the tab bar again.
    await page.waitForFunction((t) => document.querySelector('#title').textContent !== t || !document.querySelector('#tabbar').classList.contains('hidden'), before);
  }
  // The farms list is reached from the Account tab.
  if (name === 'Fermes') {
    await page.locator('#tabbar').getByText('Compte', { exact: true }).click();
    return page.getByRole('link', { name: /^Fermes et réglages/ }).click();
  }
  await page.locator('#tabbar').getByText(name, { exact: true }).click();
}
const fab = (page) => page.locator('#fab').click();
// Business dates are in Africa/Lome (UTC+0, no daylight saving).
const todayIso = new Date().toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const dmy = (d) => d.split('-').reverse().join('/');
const arrived = addDays(todayIso, -9); // broilers 1 day old on arrival: 10 days old today
const local = (page, fn, arg) => page.evaluate(fn, arg);

test('phones offline and online: nothing is lost, errors get reported and corrected', async ({ browser }) => {
  test.setTimeout(480000);
  const errors = [];
  const A = await browser.newContext();
  const B = await browser.newContext();
  const a = await A.newPage();
  const b = await B.newPage();
  watch(a, 'admin', errors);
  watch(b, 'manager', errors);

  // ---------- first-admin setup ----------
  await a.goto('/');
  await expect(a.getByRole('heading', { name: 'Installer l’application' })).toBeVisible();
  await shot(a, '01-setup');
  await a.getByLabel('Votre nom').fill(admin.name);
  await a.getByLabel('E-mail').fill(admin.email);
  await a.getByLabel('Mot de passe').fill(admin.password);
  await a.getByRole('button', { name: 'Créer le compte' }).click();
  await expect(a.locator('#title')).toHaveText('Aujourd’hui');

  // ---------- admin creates two farms ----------
  for (const name of ['SEPOPO Farm', 'Autre ferme']) {
    await tab(a, 'Fermes');
    await fab(a);
    await sheet(a).getByLabel('Nom').fill(name);
    await sheet(a).getByRole('button', { name: 'Ajouter la ferme' }).click();
    await expect(a.locator('.content')).toContainText(name);
  }
  await synced(a);

  // ---------- admin adds the owner (password) and the manager (phone + PIN) ----------
  const addPerson = async ({ name, phone, email, role, secret }) => {
    await tab(a, 'Compte');
    await a.getByRole('button', { name: /Personnes et accès/ }).click();
    await sheet(a).getByRole('button', { name: 'Ajouter une personne' }).click();
    const s = sheet(a);
    await s.locator('input[name=name]').fill(name);
    if (phone) await s.locator('input[name=phone]').fill(phone);
    if (email) await s.locator('input[name=email]').fill(email);
    await s.locator('select[name=farm_id]').selectOption({ label: 'SEPOPO Farm' });
    await s.locator('select[name=role]').selectOption(role);
    await s.locator('input[name=secret]').fill(secret);
    await s.getByRole('button', { name: 'Ajouter', exact: true }).click();
    await expect(a.locator('#toast')).toContainText(`${name} peut maintenant se connecter`);
  };
  await addPerson({ name: owner.name, email: owner.email, role: 'owner', secret: owner.password });
  await addPerson({ name: manager.name, phone: manager.phone, role: 'manager', secret: manager.pin });
  await synced(a);

  // ---------- admin adds a batch of broilers on each farm ----------
  const newBatch = async (farm, code, heads, cost) => {
    await tab(a, 'Élevage');
    await fab(a);
    await sheet(a).getByRole('button', { name: 'Nouveau lot' }).click();
    await sheet(a).getByRole('button', { name: farm }).click();
    const s = sheet(a);
    await s.locator('select[name=species_id]').selectOption({ label: 'Poulet de chair' });
    await s.locator('input[name=code]').fill(code);
    await s.locator('input[name=arrival_date]').fill(arrived);
    await s.locator('input[name=age_at_arrival_days]').fill('1');
    await s.locator('input[name=initial_headcount]').fill(String(heads));
    if (cost) {
      await s.locator('input[name=purchase_cost]').fill(cost);
      await expect(s.locator('select[name=account_id]')).toHaveValue(/.+/); // the cash is proposed
      await s.locator('select[name=account_id]').selectOption({ label: 'Payé par le propriétaire' });
    }
    await s.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(a.locator('#title')).toHaveText(`Lot ${code}`);
  };
  await newBatch('SEPOPO Farm', 'PC-2026-01', 200, '150000');
  await expect(a.locator('[data-heads]')).toHaveText('200');
  // 10 days old: starter feed, 53 g a head (template rations) for 200 heads.
  await expect(a.locator('[data-ration]')).toHaveText('10,6 kg');
  await expect(a.locator('.content')).toContainText('150 000 F');
  await newBatch('Autre ferme', 'LOT-SECRET', 30);
  await tab(a, 'Élevage');
  await expect(a.locator('.item', { hasText: 'PC-2026-01' })).toContainText('200 têtes');
  await synced(a);
  await shot(a, '02-admin-animals');

  // ---------- manager signs in with a local phone number and PIN ----------
  await b.goto('/');
  await expect(b.getByRole('heading', { name: 'Connexion' })).toBeVisible();
  await b.getByLabel('Téléphone ou e-mail').fill(manager.phone);
  await b.getByLabel('Code PIN ou mot de passe').fill(manager.pin);
  await b.getByRole('button', { name: 'Se connecter' }).click();
  await expect(b.locator('#title')).toHaveText('Aujourd’hui');
  await synced(b);
  await tab(b, 'Élevage');
  await expect(b.locator('#title')).toHaveText('Élevage');
  await expect(b.locator('.content')).toContainText('PC-2026-01');
  await expect(b.locator('.content')).not.toContainText('LOT-SECRET'); // only their farm
  await expect(b.locator('html')).toHaveAttribute('lang', 'fr');
  await shot(b, '03-manager-animals');

  // ---------- Ewe: the screens switch to Ewe; a text not written yet shows French, never a key name ----------
  await tab(b, 'Compte');
  await b.getByRole('button', { name: 'Eʋegbe' }).click();
  await expect(b.locator('html')).toHaveAttribute('lang', 'ee');
  await expect(b.locator('#tabbar')).toContainText('Lãwo');
  await expect(b.locator('#tabbar')).not.toContainText('Élevage');
  await expect(b.locator('#app')).not.toContainText(/\b(nav|sync|account|herd|enum)\.[a-z]/);
  await shot(b, '04-manager-ewe');
  await b.getByRole('button', { name: 'Français' }).click();
  await expect(b.locator('html')).toHaveAttribute('lang', 'fr');

  // ---------- manager goes offline and works: a death, a weighing, a photo ----------
  await B.setOffline(true);
  await tab(b, 'Élevage');
  await b.locator('.item', { hasText: 'PC-2026-01' }).click();
  const addEvent = async (page, type, fill) => {
    await page.getByRole('button', { name: 'Ajouter un événement' }).click();
    await sheet(page).getByRole('button', { name: type, exact: true }).click();
    await fill(sheet(page));
    await sheet(page).getByRole('button', { name: 'Continuer' }).click();
    // Once saved, only the owner can correct it: the manager checks it first.
    await expect(sheet(page)).toContainText('Vérifiez avant d’enregistrer');
    await sheet(page).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
    await expect(page.locator('#toast')).toContainText('Événement enregistré');
  };
  await addEvent(b, 'Mort', async (s) => {
    await s.locator('input[name=count]').fill('3');
    await s.locator('select[name=disease_id]').selectOption({ label: 'Coup de chaleur' });
    // The owner sees the dead animals: the manager must photograph them.
    await s.getByRole('button', { name: 'Continuer' }).click();
    await expect(s.locator('.form-error')).toHaveText('Prenez la photo des animaux morts');
    await s.locator('input[data-proof]').setInputFiles(bigImage());
    await expect(s.locator('.photo-slot.done')).toHaveCount(1);
  });
  await expect(b.locator('[data-heads]')).toHaveText('197');
  // A weighing needs a photo of the animal on the scale (the server reads the weight).
  await addEvent(b, 'Pesée', async (s) => {
    await s.locator('input[name=average_weight_kg]').fill('0,3');
    await s.getByRole('button', { name: 'Continuer' }).click();
    await expect(s.locator('.form-error')).toHaveText('Prenez la photo de l’animal sur la balance, chiffres visibles');
    await s.locator('input[data-proof]').setInputFiles(bigImage(800, 600, 'balance.bmp'));
    await expect(s.locator('.photo-slot.done')).toContainText('1 photo(s), en ajouter');
    await shot(s.page(), '05a-manager-weighing-photo');
  });
  await b.locator('input[data-upload=camera]').setInputFiles(bigImage());
  await expect(b.locator('.tile[data-att] .badge')).toHaveText('Pas envoyé');
  await expect(badge(b)).toHaveText(/Hors ligne, [1-9]\d* en attente/);
  const waiting = Number(await badge(b).getAttribute('data-waiting'));
  expect(waiting).toBe(8); // death, weighing, 3 × (photo details, photo bytes)
  // The manager can't change the batch: no editable rows, no delete, and no result (the owner's).
  await expect(b.locator('[data-edit]')).toHaveCount(0);
  await expect(b.locator('[data-money]')).toHaveCount(0);
  await expect(b.getByRole('button', { name: 'Supprimer le lot' })).toHaveCount(0);
  await shot(b, '05-manager-offline');

  // The photo was shrunk and re-encoded on the phone before being stored.
  const stored = await local(b, async () => {
    const { getAll } = await import('/js/db.js');
    const att = (await getAll('attachments')).find((x) => x.kind !== 'scale');
    const blob = (await getAll('blobs')).find((x) => x.id === att.id);
    return { size: blob.size, type: blob.blob.type, pinned: blob.pinned, width: att.width, height: att.height, mime: att.mime };
  });
  expect(stored.type).toBe('image/jpeg');
  expect(stored.mime).toBe('image/jpeg');
  expect(Math.max(stored.width, stored.height)).toBe(1600);
  expect(stored.size).toBeLessThan(9_000_054 / 10);
  expect(stored.pinned).toBe(true);

  // Reloading with no network still opens the app, with the work still there.
  await b.reload();
  await expect(b.locator('#title')).toHaveText('Lot PC-2026-01');
  await expect(b.locator('[data-heads]')).toHaveText('197');
  await expect(b.locator('[data-event-id]', { hasText: 'Mort' })).toContainText('Coup de chaleur');
  await expect(badge(b)).toHaveText(/Hors ligne, 8 en attente/);

  // Signing out is refused while work is unsent.
  await tab(b, 'Compte');
  await b.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(sheet(b)).toContainText('Travail pas encore envoyé');
  await shot(b, '06-signout-refused');
  await sheet(b).getByRole('button', { name: 'Annuler' }).click();

  // ---------- meanwhile the admin puts the batch in a building ----------
  await tab(a, 'Élevage');
  await a.locator('.item', { hasText: 'PC-2026-01' }).click();
  await a.locator('[data-edit=plot_id]').click();
  await sheet(a).locator('select[name=plot_id]').selectOption({ label: 'Poulailler 1' });
  await sheet(a).getByRole('button', { name: 'Enregistrer' }).click();
  await synced(a);

  // ---------- manager reconnects: everything on both phones ----------
  const syncNow = async (page) => {
    await page.locator('#sync').click();
    await sheet(page).getByRole('button', { name: 'Envoyer maintenant' }).click();
    await page.locator('.backdrop').click({ position: { x: 10, y: 10 } });
    await synced(page);
  };
  await B.setOffline(false);
  await synced(b);
  await tab(b, 'Élevage');
  await b.locator('.item', { hasText: 'PC-2026-01' }).click();
  await expect(b.locator('.detail-title')).toContainText('Poulailler 1');
  await expect(b.locator('.tile[data-att] .badge')).toHaveCount(0);
  // The manager opens a photo but can't delete or replace it.
  await b.locator('.tile[data-att]').first().click();
  await expect(b.locator('.viewer img')).toBeVisible();
  await expect(b.locator('.viewer [data-remove]')).toHaveCount(0);
  await b.locator('.viewer').click();

  await syncNow(a);
  await expect(a.locator('[data-heads]')).toHaveText('197');
  await expect(a.locator('.content')).toContainText('Coup de chaleur');
  await expect(a.locator('.content')).toContainText('0,3 kg en moyenne');
  await expect(a.locator('.tile[data-att] img')).toBeVisible(); // downloaded when the batch was opened
  await shot(a, '07-admin-sees-all');

  // A wrong photo: the admin replaces it, then deletes it, and the batch stays.
  await a.locator('.tile[data-att]').click();
  await expect(a.locator('.viewer img')).toBeVisible();
  await shot(a, '07b-owner-photo-actions');
  await a.locator('.viewer input[data-replace]').setInputFiles(bigImage(800, 600, 'bonne-photo.bmp'));
  await expect(a.locator('.viewer')).toHaveCount(0);
  await expect(a.locator('.tile[data-att]')).toHaveCount(1);
  await expect(a.locator('.tile[data-att] .fname')).toContainText('bonne-photo');
  await syncNow(a); // sent: deleting it now leaves a trace in the history
  await a.locator('.tile[data-att]').click();
  await a.locator('.viewer [data-remove]').click();
  await expect(sheet(a)).toContainText('Supprimer cette photo ?');
  await sheet(a).getByRole('button', { name: 'Supprimer' }).click();
  await expect(sheet(a).locator('.form-error')).toBeVisible(); // a reason is needed
  await sheet(a).locator('textarea[name=reason]').fill('Photo d’un autre lot');
  await sheet(a).getByRole('button', { name: 'Supprimer' }).click();
  await expect(a.locator('.tile[data-att]')).toHaveCount(0);
  await expect(a.locator('[data-heads]')).toHaveText('197');
  await syncNow(a);
  await expect(a.locator('.content')).toContainText('Photo supprimée. Motif : Photo d’un autre lot');
  await expect(a.locator('.content')).toContainText('Photo supprimée. Motif : Photo remplacée');
  await shot(a, '07c-owner-photo-deleted');

  // ---------- offline sign-in on the manager's phone ----------
  await tab(b, 'Compte');
  await b.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(b.getByRole('heading', { name: 'Connexion' })).toBeVisible();
  await B.setOffline(true);
  await b.getByLabel('Téléphone ou e-mail').fill(localPhone);
  await b.getByLabel('Code PIN ou mot de passe').fill(manager.pin === '0000' ? '1111' : '0000');
  await b.getByRole('button', { name: 'Se connecter' }).click();
  await expect(b.locator('.form-error')).toHaveText('Téléphone, e-mail ou code incorrect');
  await b.getByLabel('Code PIN ou mot de passe').fill(manager.pin);
  await b.getByRole('button', { name: 'Se connecter' }).click();
  await expect(b.locator('#title')).toHaveText('Aujourd’hui');
  await expect(badge(b)).toHaveText('Hors ligne');
  await shot(b, '08-offline-signin');
  await B.setOffline(false);

  // ---------- the owner adapts the farm's settings and lists (copied from the template) ----------
  const C = await browser.newContext();
  const c = await C.newPage();
  watch(c, 'owner', errors);
  await c.goto('/');
  await c.getByLabel('Téléphone ou e-mail').fill(owner.email);
  await c.getByLabel('Code PIN ou mot de passe').fill(owner.password);
  await c.getByRole('button', { name: 'Se connecter' }).click();
  await expect(c.locator('#title')).toHaveText('Aujourd’hui');
  await synced(c);
  await tab(c, 'Fermes');
  await c.getByRole('link', { name: 'Réglages de SEPOPO Farm' }).click();
  await expect(c.locator('#title')).toHaveText('Réglages, SEPOPO Farm');
  await expect(c.locator('[data-section=water]')).toContainText('1 000'); // tank capacity from the template
  await c.locator('[data-section=water]').click();
  await sheet(c).locator('input[name=tank_count]').fill('3');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('[data-section=water]')).toContainText('Nombre de polytanks3');
  await shot(c, '09-owner-settings');

  // ---------- weather alerts: the owner sets the farm's position with the phone's GPS ----------
  await C.grantPermissions(['geolocation']);
  await C.setGeolocation({ latitude: 6.537114, longitude: 1.213449 });
  await c.locator('[data-section=weather]').click();
  await sheet(c).getByRole('button', { name: 'Utiliser ma position' }).click();
  await expect(sheet(c).locator('input[name=latitude]')).toHaveValue('6.53711');
  await expect(sheet(c).locator('input[name=longitude]')).toHaveValue('1.21345');
  await shot(c, '09b-owner-weather-position');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('#toast')).toContainText('Position enregistrée');
  await expect(c.locator('[data-section=weather]')).toContainText('Latitude6,53711');
  await synced(c);
  // The evening job (18:00) reads the forecast at that position.
  const cron = await c.request.get(`/cdn-cgi/handler/scheduled?cron=${encodeURIComponent('0 18 * * *')}`);
  expect(cron.ok()).toBe(true);
  // The manager's Today screen warns of tomorrow's weather at the farm.
  await syncNow(b);
  const weather = b.locator('[data-weather]');
  await expect(weather).toContainText(/Forte pluie prévue demain \(\d\d\/\d\d\) : 43 mm/);
  await expect(weather).toContainText('Vent fort prévu demain');
  await expect(weather).toContainText('Forte chaleur prévue demain');
  // Tomorrow highlighted, then the six days after it.
  await expect(b.locator('[data-week] .wday')).toHaveCount(6);
  await expect(b.locator('[data-week] .wday.wet')).toHaveCount(1);
  await shot(b, '09c-manager-weather');

  await c.getByRole('link', { name: /^Rations/ }).click();
  await expect(c.locator('.content')).toContainText('Porc');
  await expect(c.locator('.content')).toContainText('Finition');
  await shot(c, '10-owner-rations');
  // A stage that overlaps another one of the same species is refused on the phone already.
  await fab(c);
  await sheet(c).locator('select[name=species_id]').selectOption({ label: 'Porc' });
  await sheet(c).locator('input[name=stage]').fill('Essai');
  await sheet(c).locator('input[name=day_from]').fill('200');
  await sheet(c).locator('input[name=day_to]').fill('230');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(sheet(c).locator('.form-error')).toContainText('chevauchent le stade « Finition » (151 à 240)');
  await c.keyboard.press('Escape');

  await c.locator('#back').click();
  await c.getByRole('link', { name: /^Formules d’aliment/ }).click();
  await c.locator('.row', { hasText: 'Aliment porc croissance' }).click();
  await expect(sheet(c).locator('[data-total]')).toHaveText('Total des ingrédients : 100 % (doit faire 100 %)');
  await shot(c, '11-owner-formula');
  await sheet(c).locator('input[name=pct_maize]').fill('50');
  await expect(sheet(c).locator('[data-total]')).toContainText('98 %');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(sheet(c).locator('.form-error')).toHaveText('Les ingrédients font 98 %, il faut 100 %.');
  await c.keyboard.press('Escape');

  // Deleting asks why.
  await c.locator('#back').click();
  await c.getByRole('link', { name: /^Sites et logements/ }).click();
  // Sites and their housings on one screen: a new site, then a pen added right in it.
  await fab(c);
  await sheet(c).locator('input[name=name]').fill('Zone chèvres');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await c.getByRole('button', { name: 'Ajouter dans Zone chèvres' }).click();
  await expect(sheet(c).locator('select[name=site_id] option:checked')).toHaveText('Zone chèvres');
  await sheet(c).locator('input[name=name]').fill('Enclos chèvres');
  await sheet(c).locator('select[name=kind]').selectOption('pen');
  await sheet(c).locator('input[name=capacity_heads]').fill('15');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('.card', { hasText: 'Enclos chèvres' })).toContainText('Ajouter dans Zone chèvres');
  await shot(c, '11b-owner-sites');
  // A housing that still holds animals can't be deleted: they move first.
  await c.locator('.row', { hasText: 'Poulailler 1' }).click();
  await sheet(c).getByRole('button', { name: 'Supprimer' }).click();
  await expect(c.locator('#toast')).toContainText('changez-les de logement avant de le supprimer');
  await c.keyboard.press('Escape');
  await c.locator('.row', { hasText: 'Champ 2' }).click();
  await sheet(c).getByRole('button', { name: 'Supprimer' }).click();
  await sheet(c).getByRole('button', { name: 'Supprimer' }).click();
  await expect(sheet(c).locator('.form-error')).toHaveText('Dites pourquoi vous supprimez.');
  await sheet(c).locator('textarea[name=reason]').fill('Parcelle rendue au voisin');
  await sheet(c).getByRole('button', { name: 'Supprimer' }).click();
  await expect(c.locator('.content')).not.toContainText('Champ 2');
  await synced(c);

  // ---------- the owner's pigs: a sow and a boar, the couple check, a mating, a birth ----------
  const newAnimal = async (tag, sex, extra) => {
    await tab(c, 'Élevage');
    await fab(c);
    await sheet(c).getByRole('button', { name: 'Nouvel animal' }).click();
    const s = sheet(c);
    await s.locator('select[name=species_id]').selectOption({ label: 'Porc' });
    await s.locator('input[name=birth_date]').fill('2024-03-10');
    await expect(s.locator('input[name=tag]')).toHaveValue(/^P24-\d\d$/); // proposed from the species and the year
    await s.locator('input[name=tag]').fill(tag);
    await s.locator('select[name=sex]').selectOption(sex);
    await extra?.(s);
    await s.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(c.locator('#title')).toHaveText(`Animal ${tag}`);
  };
  await newAnimal('P24-01', 'female');
  // Left on "Acheté" by mistake (purchase date = today, no price): the owner changes the
  // origin, and the purchase date goes with it instead of being refused.
  await expect(c.locator('[data-edit=purchase_date]')).toHaveCount(1);
  // A date can be emptied with its button (phone date pickers can't always do it).
  await c.locator('[data-edit=birth_date]').click();
  await sheet(c).locator('[data-clear-date]').click();
  await expect(sheet(c).locator('input[name=birth_date]')).toHaveValue('');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('[data-edit=birth_date] .value')).toHaveText('—');
  await c.locator('[data-edit=birth_date]').click();
  await expect(sheet(c).locator('[data-clear-date]')).toHaveCount(0); // nothing to clear
  await sheet(c).locator('input[name=birth_date]').fill('2024-03-10');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await c.locator('[data-edit=origin]').click();
  await expect(sheet(c)).toContainText('sa date d’achat, son prix et le compte « payé avec » seront effacés');
  await sheet(c).locator('select[name=origin]').selectOption('born_here');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('[data-edit=origin]')).toContainText('Né ici');
  await expect(c.locator('[data-edit=purchase_date]')).toHaveCount(0);
  // Her photo: later, she is chosen by it instead of by her number.
  await c.locator('input[data-upload=camera]').setInputFiles(bigImage(800, 600, 'truie.bmp'));
  await expect(c.locator('.tile[data-att] img')).toHaveCount(1);
  await newAnimal('P24-02', 'male', async (s) => {
    await s.locator('select[name=line_colour_id]').selectOption({ label: 'Rouge' });
    // Bought: when, how much, who paid. The fields go away for an animal born here.
    await s.locator('select[name=origin]').selectOption('born_here');
    await expect(s.locator('input[name=purchase_cost]')).toBeHidden();
    await s.locator('select[name=origin]').selectOption('bought');
    await expect(s.locator('input[name=purchase_date]')).toHaveValue(todayIso);
    await s.locator('input[name=purchase_cost]').fill('85000');
    await s.locator('select[name=account_id]').selectOption({ label: 'Payé par le propriétaire' });
    await s.locator('input[name=purchase_cost]').scrollIntoViewIfNeeded();
    await shot(c, '12a-owner-buy-form');
  });
  await expect(c.locator('.content')).toContainText('Prix d’achat');
  await expect(c.locator('.content')).toContainText('85 000 F');
  await expect(c.locator('.content')).toContainText('Payé par le propriétaire');
  // The owner sees what it cost so far.
  await expect(c.locator('[data-money]')).toContainText('Achat');
  await expect(c.locator('[data-money] [data-result]')).toHaveText('-85 000 F');
  await synced(c); // the page re-renders when the animal is sent
  await c.evaluate(() => document.querySelector('[data-edit=purchase_cost]')?.scrollIntoView({ block: 'center' }));
  await shot(c, '12b-owner-bought');
  await c.evaluate(() => document.querySelector('[data-money]')?.scrollIntoView({ block: 'center' }));
  await shot(c, '12c-owner-result');
  await tab(c, 'Élevage');
  await c.getByRole('link', { name: /^Reproduction/ }).click();
  await c.getByRole('button', { name: 'Vérifier un couple' }).click();
  // Each animal shows as a card with its photo, number, collar colour and age.
  const sow = sheet(c).locator('.pick', { hasText: 'P24-01' });
  await expect(sow.locator('img')).toHaveCount(1);
  await sow.click();
  await expect(sheet(c).locator('select[name=female_id]')).toHaveValue(/.+/);
  await expect(sow).toHaveAttribute('aria-pressed', 'true');
  const boar = sheet(c).locator('.pick', { hasText: 'P24-02' });
  await expect(boar).toContainText('Rouge');
  await expect(boar).toContainText('Pas de photo');
  await boar.click();
  await expect(sheet(c).locator('.verdict')).toHaveText('Pas de lien de famille : couple autorisé');
  await shot(c, '12d-owner-couple-photos');
  await sheet(c).getByRole('button', { name: 'Garder cette vérification' }).click();
  // Allowed: the mating form opens with the pair.
  await expect(sheet(c).locator('h3')).toHaveText('Nouvel accouplement');
  await sheet(c).locator('input[name=date]').fill(addDays(todayIso, -114));
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('.content')).toContainText(`Naissance attendue le ${dmy(todayIso)}`);

  await c.getByRole('link', { name: /^P24-01 × P24-02/ }).click(); // opens the sow
  await c.getByRole('button', { name: 'Ajouter un événement' }).click();
  await sheet(c).getByRole('button', { name: 'Naissance', exact: true }).click();
  await sheet(c).locator('input[name=count]').fill('3');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  // The young are registered right away: numbers proposed, father from the mating.
  await expect(sheet(c).locator('h3')).toHaveText('3 petit(s) de P24-01');
  const yy = todayIso.slice(2, 4);
  await expect(sheet(c).locator('input[name=tag0]')).toHaveValue(`P${yy}-01`);
  await expect(sheet(c).locator('input[name=tag2]')).toHaveValue(`P${yy}-03`);
  await expect(sheet(c).locator('select[name=father_id]')).toHaveValue(/.+/);
  await expect(sheet(c).locator('.pick.on')).toContainText('P24-02'); // the father's card is chosen
  await expect(sheet(c)).toContainText('Couleur de lignée des petits : Rouge');
  await sheet(c).locator('select[name=sex0]').selectOption('male');
  await shot(c, '12-owner-birth');
  await sheet(c).getByRole('button', { name: 'Enregistrer les 3 petit(s)' }).click();
  await expect(c.locator('.content')).toContainText(`P${yy}-01, P${yy}-02, P${yy}-03`);
  await expect(c.locator('.callout')).toHaveCount(0); // nothing left to register

  // Found by the number on her collar.
  await tab(c, 'Élevage');
  await c.getByRole('button', { name: 'Chercher un numéro' }).click();
  await sheet(c).locator('input[name=q]').fill('p24-01');
  await sheet(c).getByRole('button', { name: 'Chercher' }).click();
  await expect(c.locator('#title')).toHaveText('Animal P24-01');

  // A son with his mother: refused.
  await tab(c, 'Élevage');
  await c.getByRole('link', { name: /^Reproduction/ }).click();
  await c.getByRole('button', { name: 'Vérifier un couple' }).click();
  await sheet(c).locator('select[name=female_id]').selectOption({ label: 'P24-01' });
  await sheet(c).locator('select[name=male_id]').selectOption({ label: `P${yy}-01` });
  await expect(sheet(c).locator('.verdict')).toHaveText('L’un est le père ou la mère de l’autre');
  await shot(c, '13-owner-couple-refused');
  await sheet(c).getByRole('button', { name: 'Garder cette vérification' }).click();
  await expect(c.locator('.content')).toContainText('Refusé');
  await synced(c);

  // The owner's control weighing on the broilers, compared with the manager's.
  await tab(c, 'Élevage');
  await c.locator('.item', { hasText: 'PC-2026-01' }).click();
  await c.getByRole('button', { name: 'Pesée de contrôle' }).click();
  await sheet(c).locator('input[name=average_weight_kg]').fill('0,25');
  await sheet(c).locator('input[name=sample_count]').fill('10');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('.content')).toContainText(`gérant : 0,3 kg le ${dmy(todayIso)} (+20 %)`);
  await synced(c);
  await shot(c, '14-owner-control');

  // ---------- the manager reports an error on the death, offline ----------
  await syncNow(b);
  await tab(b, 'Élevage');
  await b.locator('.item', { hasText: 'PC-2026-01' }).click();
  await expect(b.locator('.content')).not.toContainText('Pesées de contrôle'); // the owner's only
  await B.setOffline(true);
  await b.locator('[data-event-id]', { hasText: 'Mort' }).click();
  await sheet(b).getByRole('button', { name: 'Signaler une erreur' }).click();
  await sheet(b).locator('textarea[name=message]').fill('Il y a eu 2 morts, pas 3');
  await sheet(b).locator('input[name=proposed_value]').fill('2');
  await shot(b, '15-manager-report');
  await sheet(b).getByRole('button', { name: 'Envoyer au propriétaire' }).click();
  await expect(b.locator('.flag-note')).toHaveCount(0); // the flag is on the event
  await expect(b.locator('[data-event-id]', { hasText: 'Mort' }).locator('svg')).toHaveCount(2); // flag and chevron
  await B.setOffline(false);
  await synced(b);

  // ---------- the owner corrects the event and answers ----------
  await tab(c, 'Fermes');
  await syncNow(c);
  await c.getByRole('link', { name: '1 erreur(s) signalée(s) à traiter' }).click();
  await expect(c.locator('#title')).toHaveText('Erreurs signalées');
  await c.locator('[data-report-id]').click();
  await expect(sheet(c)).toContainText('Il y a eu 2 morts, pas 3');
  await sheet(c).getByRole('link', { name: 'Ouvrir la fiche pour la corriger' }).click();
  await expect(c.locator('#title')).toHaveText('Lot PC-2026-01');
  await c.locator('[data-event-id]', { hasText: 'Mort' }).click();
  await sheet(c).locator('[data-edit=count]').click();
  await sheet(c).locator('input[name=count]').fill('2');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await synced(c);
  await expect(c.locator('[data-heads]')).toHaveText('198');
  await c.locator('[data-event-id]', { hasText: 'Mort' }).click();
  await expect(sheet(c).locator('.hist').first()).toContainText('Nombre d’animaux : 3 → 2');
  await sheet(c).locator('[data-report-id]').click();
  await sheet(c).locator('select[name=status]').selectOption('corrected');
  await sheet(c).locator('textarea[name=answer]').fill('Corrigé, merci');
  await sheet(c).getByRole('button', { name: 'Enregistrer la réponse' }).click();
  await synced(c);
  await shot(c, '16-owner-corrected');

  // ---------- the manager sees the answer ----------
  await syncNow(b);
  await expect(b.locator('[data-heads]')).toHaveText('198');
  await b.locator('[data-event-id]', { hasText: 'Mort' }).click();
  await expect(sheet(b).locator('[data-report-id]')).toContainText('Réponse : Corrigé, merci');
  await expect(sheet(b).locator('.hist')).toHaveCount(0); // the history is for the owner
  await c.keyboard.press('Escape');
  await b.keyboard.press('Escape');
  await tab(b, 'Compte');
  await b.getByRole('link', { name: /Mes erreurs signalées/ }).click();
  await expect(b.locator('[data-report-id] .status')).toHaveText('Corrigé');
  await shot(b, '17-manager-answer');

  // ---------- stock: the owner's opening inventory and the week's numbered bags ----------
  await tab(c, 'Stock');
  await expect(c.locator('.content')).toContainText('Rien en stock pour l’instant');
  await fab(c);
  await sheet(c).getByRole('button', { name: 'Inventaire de départ' }).click();
  await sheet(c).locator('select[name=item_id]').selectOption({ label: 'Aliment démarrage chair' });
  await expect(sheet(c).locator('select[name=unit_id] option:checked')).toHaveText('sac 50 kg'); // the product's usual unit
  await sheet(c).locator('input[name=quantity]').fill('4');
  await sheet(c).locator('input[name=total_cost]').fill('60000');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('.item', { hasText: 'Aliment démarrage chair' })).toContainText('200 kg (4 sac 50 kg)');

  await c.getByRole('link', { name: /^Contrôle du samedi/ }).click();
  await c.getByRole('button', { name: 'Remettre l’aliment de la semaine' }).click();
  // 198 broilers: 10,49 kg a day × 7 = 73,4 kg: 2 bags of starter feed.
  const starterLine = sheet(c).locator('.handover .row', { hasText: 'Aliment démarrage chair', has: c.locator('input[name^="n_"]') });
  await expect(starterLine).toContainText('73,4 kg pour 7 jours');
  await expect(starterLine.locator('input')).toHaveValue('2');
  await expect(sheet(c).locator('[data-numbers]')).toContainText('Numéros 1 à');
  await sheet(c).getByRole('button', { name: 'Enregistrer les sacs' }).click();
  await expect(c.locator('#toast')).toContainText('Sacs n° 1 à');
  const bagRow = (n) => c.locator('[data-bag]', { hasText: new RegExp(`Sac n° ${n}(?!\\d)`) });
  await expect(bagRow(1)).toContainText('À contrôler');
  await synced(c);

  // ---------- the manager gives feed offline: bag number and two photos ----------
  await syncNow(b);
  await tab(b, 'Stock');
  await expect(b.locator('.content')).not.toContainText('Contrôle du samedi'); // the owner's only
  await expect(b.locator('.item', { hasText: 'Aliment démarrage chair' })).toContainText('200 kg');
  await B.setOffline(true);
  await tab(b, 'Aujourd’hui');
  const pc = b.locator('.feed-list .row', { hasText: 'PC-2026-01' });
  await expect(pc).toContainText('Aliment démarrage chair · 10,49 kg');
  await pc.getByRole('button', { name: 'Donner' }).click();
  await expect(sheet(b).locator('h3')).toHaveText('Aliment pour PC-2026-01');
  await expect(sheet(b).locator('input[name=quantity]')).toHaveValue('10,49');
  await sheet(b).locator('input[name=quantity]').fill('10,5');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b).locator('.form-error')).toHaveText('Choisissez le numéro du sac');
  await sheet(b).locator('select[name=bag_number]').selectOption('1');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b).locator('.form-error')).toHaveText('Prenez les deux photos : le sac sur la balance et les mangeoires');
  await sheet(b).locator('input[data-photo=scale]').setInputFiles(bigImage(800, 600, 'balance.bmp'));
  await sheet(b).locator('input[data-photo=feeders]').setInputFiles(bigImage(800, 600, 'mangeoires.bmp'));
  await expect(sheet(b).locator('.photo-slot.done')).toHaveCount(2);
  await shot(b, '19-manager-feed');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b)).toContainText('Vérifiez avant d’enregistrer');
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(pc).toContainText('Donné');
  await expect(badge(b)).toHaveText('Hors ligne, 5 en attente'); // the exit, two photo details, two photo files
  await shot(b, '20-manager-today');
  await B.setOffline(false);
  await synced(b);
  await tab(b, 'Stock');
  await expect(b.locator('.item', { hasText: 'Aliment démarrage chair' })).toContainText('189,5 kg (3,79 sac 50 kg)');

  // A vaccine needs a photo of the vial or the box when the manager records it.
  await tab(b, 'Élevage');
  await b.locator('.item', { hasText: 'PC-2026-01' }).click();
  await b.getByRole('button', { name: 'Ajouter un événement' }).click();
  await sheet(b).getByRole('button', { name: 'Vaccin', exact: true }).click();
  await sheet(b).locator('select[name=product_id]').selectOption({ label: 'Vaccin Newcastle' });
  await sheet(b).locator('input[name=count]').fill('197');
  // The dose expected for the heads treated, proposed as the quantity taken from the stock.
  await expect(sheet(b).locator('[data-dose]')).toHaveText('Dose prévue : 197 dose.');
  await expect(sheet(b).locator('[data-stock-qty]')).toHaveValue('197');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b).locator('.form-error')).toHaveText('Prenez la photo du flacon ou de la boîte du produit');
  await sheet(b).locator('input[data-proof]').setInputFiles(bigImage(800, 600, 'flacon.bmp'));
  await expect(sheet(b).locator('.photo-slot.done')).toHaveCount(1);
  await shot(b, '35-manager-vaccine');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(b.locator('#toast')).toContainText('Événement enregistré');
  await synced(b);

  // The vet comes, offline: his fee leaves the cash and needs a photo of the bill.
  await B.setOffline(true);
  await b.getByRole('button', { name: 'Ajouter un événement' }).click();
  await sheet(b).getByRole('button', { name: 'Visite du vétérinaire' }).click();
  await sheet(b).locator('input[name=vet_name]').fill('Dr Agbeko');
  await sheet(b).locator('[name=diagnosis]').fill('Coccidiose');
  await sheet(b).locator('input[name=fee]').fill('7500');
  await sheet(b).locator('select[name=account_id]').selectOption({ label: 'Caisse espèces' });
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b).locator('.form-error')).toHaveText('Prenez la photo de la facture ou de l’ordonnance');
  await sheet(b).locator('input[data-proof]').setInputFiles(bigImage(800, 600, 'facture.bmp'));
  await shot(b, '35b-manager-vet-visit');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(b.locator('#toast')).toContainText('Visite enregistrée');
  await expect(b.locator('.content')).toContainText('Dr Agbeko');
  await B.setOffline(false);
  await synced(b);

  // ---------- broods: offline, the manager sets turkey eggs in the incubator, then records the hatch ----------
  const setOn = addDays(todayIso, -29); // a turkey hatches after 28 days: due yesterday
  await B.setOffline(true);
  await tab(b, 'Élevage');
  await b.getByRole('link', { name: /^Couvées/ }).click();
  await expect(b.locator('#title')).toHaveText('Couvées');
  await b.getByRole('button', { name: 'Mettre des œufs à couver' }).click();
  await sheet(b).locator('select[name=species_id]').selectOption({ label: 'Dinde' });
  await sheet(b).locator('select[name=method]').selectOption('incubator');
  await sheet(b).locator('input[name=set_date]').fill(setOn);
  await sheet(b).locator('input[name=eggs_set]').fill('15');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b)).toContainText('Vérifiez avant d’enregistrer');
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(b.locator('#toast')).toContainText('Couvée enregistrée');
  await expect(b.locator('#title')).toHaveText('Couvée');
  await expect(b.locator('.content')).toContainText(dmy(setOn));
  await expect(b.locator('.callout')).toContainText(`Éclosion attendue le ${dmy(addDays(setOn, 28))}`);
  await b.locator('[data-hatch]').click();
  await sheet(b).locator('input[name=chicks_hatched]').fill('11');
  await shot(b, '36-manager-hatch');
  await sheet(b).getByRole('button', { name: 'Enregistrer l’éclosion' }).click();
  await expect(b.locator('#toast')).toContainText('11 poussins enregistrés dans un nouveau lot');
  await expect(b.locator('.stat')).toContainText('73 %');
  await expect(b.locator('[data-hatch]')).toHaveCount(0);
  await expect(b.locator('[data-edit]')).toHaveCount(0); // only the owner corrects it
  await shot(b, '37-manager-brood');
  await b.getByRole('link', { name: /Lot des poussins/ }).click();
  await expect(b.locator('[data-heads]')).toHaveText('11');

  // ---------- still offline, the manager moves 4 chicks to another henhouse, then the rest ----------
  await b.getByRole('button', { name: 'Changer de logement' }).click();
  await sheet(b).locator('select[name=to_plot_id]').selectOption({ label: 'Poulailler 2' });
  await sheet(b).locator('input[name=heads]').fill('4');
  await expect(sheet(b).locator('input[name=code]')).toBeVisible();
  await shot(b, '38-manager-move');
  await sheet(b).getByRole('button', { name: 'Enregistrer le changement' }).click();
  await expect(b.locator('#toast')).toContainText('4 têtes déplacées vers Poulailler 2');
  await expect(b.locator('[data-heads]')).toHaveText('7');
  await b.getByRole('button', { name: 'Changer de logement' }).click();
  await expect(sheet(b).locator('input[name=code]')).toBeHidden(); // no number: the whole batch
  await sheet(b).locator('select[name=to_plot_id]').selectOption({ label: 'Poulailler 1' });
  await sheet(b).getByRole('button', { name: 'Enregistrer le changement' }).click();
  await expect(b.locator('#toast')).toContainText('Lot déplacé vers Poulailler 1');
  await expect(b.locator('.detail-title')).toContainText('Poulailler 1');
  await expect(b.locator('.content')).toContainText('Tout le lot vers Poulailler 1');
  await shot(b, '39-manager-moved');
  await b.getByRole('link', { name: /Poulailler 2, lot/ }).click();
  await expect(b.locator('[data-heads]')).toHaveText('4');
  await expect(b.locator('.content')).toContainText('Venu du lot');
  await B.setOffline(false);
  await synced(b);
  await local(b, () => (location.hash = '#/animals')); // several screens deep: back to the list

  // ---------- the farm site by site, housing by housing ----------
  await b.getByRole('link', { name: 'Sites', exact: true }).click();
  await expect(b.locator('#title')).toHaveText('Sites et logements');
  await expect(b.locator('.group-title').filter({ hasText: 'Site principal' })).toHaveCount(1);
  await expect(b.locator('[data-housing]').filter({ hasText: 'Poulailler 2' })).toContainText('Poulailler');
  await expect(b.locator('[data-housing]').filter({ hasText: 'Poulailler 2' })).toContainText(/\d+ têtes/);
  await shot(b, '39b-manager-sites');
  await local(b, () => (location.hash = '#/animals'));
  // Two sites now: the Animals tab lists them site by site, the main site first.
  await expect(b.locator('h2.section').first()).toContainText('Site principal');
  await expect(b.locator('h2.section', { hasText: 'Sans logement' })).toHaveCount(1);
  await expect(b.locator('[data-chip="site:"]')).toHaveText('Tous les sites');
  await expect(b.locator('[data-chip="site:"]')).toHaveAttribute('aria-pressed', 'true');
  await shot(b, '39c-manager-animals-by-site');

  // ---------- Saturday: the owner counts, checks the bags and sees what does not add up ----------
  await syncNow(c);
  await expect(bagRow(1)).toContainText('10,5 kg sortis, reste 39,5 kg');
  await bagRow(1).click();
  await expect(sheet(c)).toContainText('Sorti d’après les saisies10,5 kg');
  await sheet(c).getByRole('button', { name: 'Entamé' }).click();
  await expect(c.locator('#toast')).toContainText('Sac n° 1 contrôlé');
  await bagRow(2).click();
  await sheet(c).getByRole('button', { name: 'Manquant' }).click();
  await c.getByRole('button', { name: 'Compter le stock' }).click();
  await sheet(c).getByRole('button', { name: 'Aliment démarrage chair' }).click();
  await expect(sheet(c)).toContainText('il devrait y avoir 189,5 kg (3,79 sac 50 kg)');
  await sheet(c).locator('input[name=quantity]').fill('3');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  const toCheck = c.locator('[data-alert]');
  await expect(toCheck.filter({ hasText: 'Sac n° 2 manquant' })).toHaveCount(1);
  await expect(toCheck.filter({ hasText: 'Aliment démarrage chair : compté 150, attendu 189,5 (-21 %)' })).toHaveCount(1);
  await expect(toCheck.filter({ hasText: 'PC-2026-01 : votre pesée est à +20 % de celle du gérant' })).toHaveCount(1);
  // The weight read on the photo of the scale (0,24 kg) against the manager's 0,3 kg.
  const scaleAlert = toCheck.filter({ hasText: 'PC-2026-01 : pesée du gérant 0,3 kg, la balance affiche 0,24 kg sur la photo (+25 %)' });
  await expect(scaleAlert).toHaveCount(1);
  await scaleAlert.click();
  await expect(sheet(c).locator('[data-scale=gap]')).toHaveText('Poids lu sur la photo : 0,24 kg, mais le gérant a saisi 0,3 kg (+25 %). Regardez la photo.');
  await shot(c, '21a-owner-scale-gap');
  await c.keyboard.press('Escape');
  await expect(toCheck.filter({ hasText: 'Sortie sans' })).toHaveCount(0); // bag and photos were there
  await synced(c);
  await shot(c, '21-owner-control');

  // The feed exit carries its photos, the time on the phone and the time it reached the server.
  await c.locator('#back').click();
  await c.locator('.item', { hasText: 'Aliment démarrage chair' }).click();
  await c.locator('[data-move]', { hasText: 'Sortie' }).click();
  await expect(sheet(c)).toContainText('PC-2026-01');
  await expect(sheet(c).locator('.tile[data-att]')).toHaveCount(2);
  await expect(sheet(c)).toContainText('Reçu par le serveur');
  await c.keyboard.press('Escape');

  // ---------- feed made on the farm: the formula takes the ingredients out ----------
  await tab(c, 'Stock');
  await fab(c);
  await sheet(c).getByRole('button', { name: 'Fabriquer de l’aliment' }).click();
  await sheet(c).locator('select[name=formula_id]').selectOption({ label: 'Aliment porc croissance' });
  await sheet(c).locator('input[name=quantity_kg]').fill('100');
  await expect(sheet(c).locator('[data-needs]')).toContainText('Maïs grain');
  await shot(c, '22-owner-feed-made');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('#toast')).toContainText('Fabrication enregistrée');
  await tab(c, 'Stock');
  await expect(c.locator('.item', { hasText: 'Aliment porc croissance' })).toContainText('100 kg (2 sac 50 kg)');
  await expect(c.locator('.item', { hasText: 'Maïs grain' })).toContainText('kg');
  await synced(c);

  // ---------- a mix ground in the farm's machine: products bought + plants of the farm ----------
  await fab(c);
  await sheet(c).getByRole('button', { name: 'Broyer un mélange' }).click();
  await sheet(c).locator('select[name=feed_id]').selectOption({ label: 'Aliment porc croissance' });
  await sheet(c).locator('[data-line="0"] [data-item]').selectOption({ label: 'Tourteau de palmiste' });
  await sheet(c).locator('[data-line="0"] [data-kg]').fill('30');
  await sheet(c).getByRole('button', { name: 'Ajouter un produit' }).click();
  await sheet(c).locator('[data-line="1"] [data-item]').selectOption({ label: 'Sel' });
  await sheet(c).getByRole('button', { name: 'Retirer cette ligne' }).nth(1).click();
  await expect(sheet(c).locator('[data-line]')).toHaveCount(1);
  await sheet(c).locator('input[name=farm_plants_kg]').fill('50');
  await expect(sheet(c).locator('[data-sum]')).toContainText('Total mis dans la machine80 kg');
  await sheet(c).locator('input[name=quantity_kg]').fill('78');
  // 30 kg of palm kernel cake at its usual price (5 000 F a 50 kg bag), over the 78 kg of mix.
  await expect(sheet(c).locator('[data-sum]')).toContainText('Coût des produits achetés3 000 F');
  await expect(sheet(c).locator('[data-sum]')).toContainText('Prix du kilo de mélange38 F');
  await shot(c, '22b-owner-ground-mix');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('#toast')).toContainText('Mélange enregistré');
  await expect(c.locator('.item', { hasText: 'Aliment porc croissance' })).toContainText('178 kg');
  await c.locator('.item', { hasText: 'Aliment porc croissance' }).click();
  await c.locator('[data-move]', { hasText: '78 kg' }).click();
  await expect(sheet(c)).toContainText('Dont 50 kg de plantes de la ferme.');
  await c.keyboard.press('Escape');
  await synced(c);

  // ---------- the manager gives the mix to several at once: weighed once, two photos ----------
  await syncNow(b);
  await tab(b, 'Aujourd’hui');
  await b.getByRole('button', { name: 'Donner à plusieurs lots' }).click();
  await sheet(b).locator('select[name=item_id]').selectOption({ label: 'Aliment porc croissance' });
  await sheet(b).locator('input[name=quantity]').fill('12');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b).locator('.form-error')).toHaveText('Cochez au moins un lot ou une espèce');
  const pigs = sheet(b).locator('.check-row', { hasText: 'Porc' });
  await pigs.locator('input[type=checkbox]').check();
  await expect(pigs.locator('[data-share]')).toHaveText('12 kg');
  await expect(sheet(b).locator('[data-how]')).not.toBeEmpty();
  await sheet(b).locator('input[data-photo=scale]').setInputFiles(bigImage(800, 600, 'melange.bmp'));
  await sheet(b).locator('input[data-photo=feeders]').setInputFiles(bigImage(800, 600, 'mangeoires.bmp'));
  await shot(b, '22c-manager-feed-several');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b)).toContainText('Vérifiez avant d’enregistrer');
  const shares = await sheet(b).locator('.row').count();
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(b.locator('#toast')).toContainText('Aliment enregistré pour chaque lot');
  await synced(b);
  // One exit per pig, all with the same two photos.
  await syncNow(c);
  await tab(c, 'Stock');
  await expect(c.locator('.item', { hasText: 'Aliment porc croissance' })).toContainText('166 kg');
  await c.locator('.item', { hasText: 'Aliment porc croissance' }).click();
  await c.locator('[data-move]', { hasText: 'Sortie' }).first().click();
  // The summary showed the product, the total, then one line per pig.
  await expect(sheet(c)).toContainText(`Donné en une fois à ${shares - 2} lots ou animaux : 12 kg en tout.`);
  await expect(sheet(c).locator('.tile[data-att]')).toHaveCount(2);
  await c.keyboard.press('Escape');

  // ---------- money: the manager sells part of the batch, partly on credit ----------
  const firstOfMonth = `${todayIso.slice(0, 8)}01`;
  await syncNow(b);
  await tab(b, 'Élevage');
  await b.locator('.item', { hasText: 'PC-2026-01' }).click();
  const headsBefore = Number(await b.locator('[data-heads]').textContent());
  await b.getByRole('button', { name: 'Vendre' }).click();
  await expect(sheet(b).locator('h3')).toHaveText('Vendre PC-2026-01');
  await expect(sheet(b).locator('select[name=item_id] option:checked')).toHaveText('Poulet de chair');
  await expect(sheet(b).locator('select[name=unit_id] option:checked')).toHaveText('tête');
  await sheet(b).locator('input[name=quantity]').fill('10');
  await expect(sheet(b).locator('input[name=quantity_heads]')).toHaveValue('10');
  await sheet(b).locator('input[name=unit_price]').fill('2500');
  await expect(sheet(b).locator('input[name=paid_now]')).toHaveValue('25 000');
  await sheet(b).locator('input[name=paid_now]').fill('20000');
  await expect(sheet(b).locator('[data-total]')).toHaveText('Total 25 000 F · crédit 5 000 F');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b).locator('.form-error')).toHaveText('Une vente à crédit demande un client');
  await sheet(b).locator('input[name=new_customer]').fill('Ama Restaurant');
  await shot(b, '23-manager-sale');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(b.locator('#toast')).toContainText('Vente enregistrée');
  await expect(b.locator('[data-heads]')).toHaveText(String(headsBefore - 10)); // the sale lowers the batch
  await expect(b.locator('.content')).toContainText('25 000 F');

  await tab(b, 'Ma caisse');
  await expect(b.locator('#title')).toHaveText('Ma caisse');
  await expect(b.locator('[data-cash]')).toHaveText('12 500 F');
  // His cash of the day: this morning, in and out today, now; only today's entries.
  await expect(b.locator('[data-cash-day]')).toContainText('Ce matin');
  await expect(b.locator('[data-cash-day]')).toContainText('Entré aujourd’hui');
  await expect(b.locator('.content')).toContainText('Les mouvements d’aujourd’hui');
  await expect(b.locator('.content')).not.toContainText('Charges fixes'); // the owner's only
  await expect(b.locator('.content')).not.toContainText('Payé par le propriétaire');
  await b.getByRole('link', { name: /Ama Restaurant/ }).click();
  await expect(b.locator('[data-credit]')).toHaveText('5 000 F');
  await b.getByRole('button', { name: 'Remboursement' }).click();
  await expect(sheet(b).locator('[data-owes]')).toHaveText('Il doit 5 000 F');
  await sheet(b).locator('input[name=amount]').fill('3000');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(b.locator('[data-credit]')).toHaveText('2 000 F');
  // The sale's receipt: amounts, what is left, and the WhatsApp text (offline too).
  await b.locator('[data-rec^="sales:"]').click();
  await sheet(b).getByRole('button', { name: 'Reçu' }).click();
  await expect(b.locator('.sheet.open')).toHaveCount(0);
  await expect(b.locator('.receipt')).toContainText('Ama Restaurant');
  await expect(b.locator('.receipt')).toContainText('Poulet de chair');
  await expect(b.locator('.receipt-line.strong').first()).toContainText('25 000 F');
  await expect(b.locator('.receipt-line', { hasText: 'Payé' }).first()).toContainText('20 000 F');
  await expect(b.locator('.receipt-line', { hasText: 'Reste dû' })).toContainText('5 000 F');
  await expect(b.locator('.receipt-line', { hasText: 'Crédit total' })).toContainText('2 000 F');
  const wa = decodeURIComponent(await b.getByRole('link', { name: 'Envoyer sur WhatsApp' }).getAttribute('href'));
  expect(wa).toMatch(/^https:\/\/wa\.me\/\?text=/);
  expect(wa).toContain('Poulet de chair : 10 tête × 2 500 F = 25 000 F');
  expect(wa).toContain('*Reste dû sur cette vente : 5 000 F*');
  await shot(b, '23b-manager-receipt');
  await b.locator('#back').click();
  await expect(b.locator('[data-credit]')).toHaveText('2 000 F');
  await tab(b, 'Ma caisse');
  await b.getByRole('button', { name: 'Dépense' }).click();
  await sheet(b).locator('select[name=category_id]').selectOption({ label: 'Carburant' });
  await sheet(b).locator('input[name=amount]').fill('4000');
  await sheet(b).locator('input[data-receipt]').setInputFiles(bigImage(800, 600, 'recu.bmp'));
  await expect(sheet(b).locator('.photo-slot.done')).toHaveCount(1);
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(b.locator('[data-cash]')).toHaveText('11 500 F');
  await synced(b);
  await shot(b, '24-manager-money');

  // ---------- the owner: fixed charges, an investment, what each customer owes ----------
  await syncNow(c);
  await tab(c, 'Finances');
  await expect(c.locator('[data-cash]')).toHaveText('11 500 F');
  await expect(c.locator('.content')).toContainText('Ama Restaurant');
  await c.getByRole('button', { name: 'Entrée d’argent' }).click();
  await sheet(c).locator('select[name=category_id]').selectOption({ label: 'Apport du propriétaire' });
  await sheet(c).locator('input[name=amount]').fill('50000');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('[data-cash]')).toHaveText('61 500 F');
  await c.locator('[data-charges-link]').click();
  await expect(c.locator('#title')).toHaveText('Charges fixes et investissements');
  await c.getByRole('button', { name: 'Nouvelle charge fixe' }).click();
  await sheet(c).locator('input[name=name]').fill('Salaire du gardien');
  await sheet(c).locator('input[name=amount_per_month]').fill('30000');
  await sheet(c).locator('input[name=start_date]').fill(firstOfMonth);
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  const charge = c.locator('[data-rec^="fixed_charges:"]', { hasText: 'Salaire du gardien' });
  await expect(charge).toContainText('Reste 30 000 F');
  await charge.click();
  await sheet(c).getByRole('button', { name: 'Payer' }).click();
  await expect(sheet(c).locator('input[name=amount]')).toHaveValue('30 000');
  await sheet(c).locator('select[name=category_id]').selectOption({ label: 'Salaires' });
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(charge).toContainText('À jour');
  await c.getByRole('button', { name: 'Nouvel investissement' }).click();
  await sheet(c).locator('input[name=what]').fill('Pompe solaire');
  await sheet(c).locator('select[name=type]').selectOption('water_energy');
  await sheet(c).locator('input[name=amount]').fill('600000');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('[data-rec^="investments:"]', { hasText: 'Pompe solaire' })).toContainText('10 000 F par mois sur 5 ans, reste 590 000 F');
  await shot(c, '25d-owner-charges');
  await c.locator('#back').click();
  await expect(c.locator('#title')).toHaveText('Finances');
  await expect(c.locator('[data-cash]')).toHaveText('31 500 F');
  await expect(c.locator('[data-charges-link]')).toContainText('1 charge(s) fixe(s) · 1 investissement(s)');
  // The boar bought by the owner is in the money, not in the manager's cash.
  await expect(c.locator('.content')).toContainText('Achat d’animal · P24-02');
  await synced(c);
  await shot(c, '25-owner-money');
  // The month site by site: what each site's livestock cost and brought in.
  await expect(c.locator('[data-site-money]').first()).toContainText('Site principal');
  await c.locator('[data-site-money]').first().scrollIntoViewIfNeeded();
  await shot(c, '25c-owner-money-sites');

  // What the farm owes the owner: his money brought in, the boar he paid; he leaves the boar out.
  const francs = async (l) => Number((await l.textContent()).replace(/\D/g, ''));
  await c.locator('[data-advances]').click();
  await expect(c.locator('#title')).toHaveText('Ce que la ferme doit au propriétaire');
  await expect(c.locator('.content')).toContainText('Apport du propriétaire');
  const owedBefore = await francs(c.locator('[data-owed]'));
  expect(owedBefore).toBeGreaterThanOrEqual(135000);
  await c.locator('[data-line]', { hasText: 'P24-02' }).locator('input[data-refund]').uncheck();
  await expect(c.locator('[data-owed]')).toHaveText(`${String(owedBefore - 85000).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} F`);
  await expect(c.locator('.content')).toContainText('85 000 F ne sont pas à rembourser.');
  await synced(c);
  await shot(c, '25b-owner-advances');
  await tab(c, 'Finances');

  // The manager never receives the owner's tables.
  await syncNow(b);
  const ownerRows = await local(b, async () => {
    const { openDb, getAll } = await import('/js/db.js');
    await openDb();
    const accounts = (await getAll('money_accounts')).filter((a) => ['bank', 'savings_group'].includes(a.kind));
    return (await Promise.all(['fixed_charges', 'investments', 'owner_expenses', 'owner_waivers'].map((t) => getAll(t)))).flat().length + accounts.length;
  });
  expect(ownerRows).toBe(0);
  // Nor the owner's bank and tontine: only the daily cash.
  await tab(b, 'Ma caisse');
  await expect(b.locator('[data-cash]')).toHaveText((await c.locator('[data-cash]').textContent()).trim());
  await expect(b.locator('.content')).not.toContainText('Banque');
  await expect(b.locator('.content')).not.toContainText('Tontine');
  await expect(c.locator('.content')).toContainText('Banque');

  // ---------- the owner lists the workers ----------
  await tab(c, 'Fermes');
  await c.getByRole('link', { name: 'Réglages de SEPOPO Farm' }).click();
  await c.getByRole('link', { name: /^Ouvriers/ }).click();
  for (const [wName, pay, rate] of [['Yao', 'daily', '2000'], ['Koffi', 'monthly', '']]) {
    await fab(c);
    await sheet(c).locator('input[name=name]').fill(wName);
    await sheet(c).locator('select[name=role]').selectOption(pay === 'daily' ? 'worker' : 'guard');
    await sheet(c).locator('select[name=pay_type]').selectOption(pay);
    if (rate) await sheet(c).locator('input[name=daily_rate]').fill(rate);
    await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
    await expect(c.locator('.content')).toContainText(wName);
  }
  await synced(c);

  // ---------- the manager in the field, offline: rain, a crop and its harvest, pumping, fuel, the roll call ----------
  await syncNow(b);
  await B.setOffline(true);
  await tab(b, 'Aujourd’hui');
  const confirm = async () => {
    await sheet(b).getByRole('button', { name: 'Continuer' }).click();
    await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  };
  await b.locator('[data-work^="rain:"]').click();
  await sheet(b).locator('select[name=strength]').selectOption('strong');
  await sheet(b).locator('input[name=mm]').fill('18');
  await confirm();
  await expect(b.locator('#toast')).toContainText('Pluie enregistrée');

  await b.getByRole('link', { name: /^Cultures et pluie/ }).click();
  await expect(b.locator('[data-rain-week]')).toHaveText('1 jour(s), 18 mm');
  await fab(b);
  await sheet(b).getByRole('button', { name: 'Nouvelle culture' }).click();
  await sheet(b).locator('select[name=crop_id]').selectOption({ label: 'Maïs' });
  await expect(sheet(b).locator('input[name=code]')).toHaveValue(`MAIS-${todayIso.slice(0, 4)}-1`);
  await sheet(b).locator('input[name=sowing_date]').fill(addDays(todayIso, -110));
  await sheet(b).locator('input[name=area_m2]').fill('2500');
  await confirm();
  await expect(b.locator('#title')).toHaveText(`MAIS-${todayIso.slice(0, 4)}-1`);
  await expect(b.locator('.content')).toContainText('La date de première récolte est passée');
  await b.getByRole('button', { name: 'Récolte' }).click();
  await expect(sheet(b).locator('select[name=item_id] option:checked')).toHaveText('Maïs grain');
  await expect(sheet(b).locator('select[name=unit_id] option:checked')).toHaveText('bassine');
  await sheet(b).locator('input[name=quantity]').fill('6');
  await sheet(b).locator('input[data-proof]').setInputFiles(bigImage(800, 600, 'bassines.bmp')); // the harvest's photo
  await confirm();
  await expect(b.locator('[data-harvested]')).toHaveText('120 kg'); // 6 basins of 20 kg
  await expect(b.locator('.content')).not.toContainText('La date de première récolte est passée');
  await shot(b, '26-manager-crop');
  // The crops have their own tab, site by site.
  await tab(b, 'Cultures');
  await expect(b.locator('#title')).toHaveText('Cultures et pluie');
  await expect(b.locator('.content')).toContainText(`MAIS-${todayIso.slice(0, 4)}-1`);
  await shot(b, '26b-manager-crops-tab');
  // A soil analysis is optional: the plot, a few results as on the lab's bulletin and its photo.
  await expect(b.locator('.content')).toContainText('Aucune analyse. Ce n’est pas obligatoire');
  await fab(b);
  await sheet(b).getByRole('button', { name: 'Analyse de sol' }).click();
  await expect(sheet(b).locator('select[name=plot_id] option', { hasText: 'Poulailler' })).toHaveCount(0);
  await sheet(b).locator('select[name=plot_id]').selectOption({ label: 'Champ 1' });
  await sheet(b).locator('input[name=lab]').fill('ITRA Lomé');
  await sheet(b).locator('input[name=ph]').fill('5,8');
  await sheet(b).locator('input[name=organic_matter]').fill('2,1');
  await sheet(b).locator('input[name=potassium]').fill('faible');
  await sheet(b).locator('input[data-proof]').setInputFiles(bigImage(800, 600, 'bulletin.bmp'));
  await shot(b, '26c-manager-soil-test');
  await confirm();
  await expect(b.locator('#toast')).toContainText('Analyse de sol enregistrée');
  await expect(b.locator('[data-soil]')).toContainText('pH 5,8');
  await expect(b.locator('[data-soil]')).toContainText('MO 2,1 %');
  await expect(b.locator('[data-soil]')).toContainText('Champ 1');
  await b.locator('[data-soil]').scrollIntoViewIfNeeded();
  await shot(b, '26d-manager-soil-list');

  await tab(b, 'Aujourd’hui');
  await b.getByRole('link', { name: /^Eau et carburant/ }).click();
  await fab(b);
  await sheet(b).getByRole('button', { name: 'Achat de carburant' }).click();
  await sheet(b).locator('input[name=litres]').fill('20');
  await sheet(b).locator('input[name=purchase_cost]').fill('14000');
  await confirm();
  await expect(b.locator('[data-fuel]')).toHaveText('20 L');
  await tab(b, 'Aujourd’hui');
  await b.locator('[data-work^="pump:"]').click();
  await expect(sheet(b)).toContainText('La ferme en a 3');
  await sheet(b).locator('input[name=tanks_filled]').fill('3');
  await sheet(b).locator('input[name=start_time]').fill('07:00');
  await sheet(b).locator('input[name=end_time]').fill('09:00');
  await sheet(b).locator('input[name=litres]').fill('3');
  await confirm();
  await expect(b.locator('.content')).toContainText('Pompé aujourd’hui · 17 L de carburant');

  await b.locator('[data-work^="roll:"]').click();
  await sheet(b).locator('.row.roll', { hasText: 'Yao' }).getByRole('button', { name: 'Journée' }).click();
  await sheet(b).locator('.row.roll', { hasText: 'Koffi' }).getByRole('button', { name: '½' }).click();
  await sheet(b).locator('input[name=task]').fill('Sarclage');
  await sheet(b).locator('select[name=crop_id]').selectOption({ label: 'Maïs' });
  // The roll call needs the photo of the group, taken on the spot.
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b).locator('.form-error')).toHaveText('Prenez la photo du groupe au travail');
  await sheet(b).locator('input[data-proof]').setInputFiles(bigImage(800, 600, 'groupe.bmp'));
  await shot(b, '27-manager-roll-call');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b)).toContainText('une demi-journée');
  await expect(sheet(b)).toContainText('Photo du groupe');
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(b.locator('#toast')).toContainText('2 présence(s) enregistrée(s)');
  await expect(b.locator('.content')).toContainText('1,5 journée(s) de travail aujourd’hui');
  // Rain tomorrow (43 mm): no spraying on the maize growing.
  await expect(b.locator('[data-crop-advice]')).toContainText('Pas de traitement demain sur Maïs : la pluie (43 mm) laverait le produit. Prochain jour favorable pour traiter : le');
  await shot(b, '28-manager-today-farm');
  await b.locator('[data-crop-advice]').scrollIntoViewIfNeeded();
  await shot(b, '28b-manager-crop-advice');
  await B.setOffline(false);
  await synced(b);
  // The harvest is in the stock, without a second entry.
  await tab(b, 'Stock');
  await expect(b.locator('.item', { hasText: 'Maïs grain' })).toContainText('68 kg'); // 120 kg harvested − 52 kg used for the pig feed made earlier

  // ---------- the owner: wages due, pay, fuel per pumping ----------
  await syncNow(c);
  await tab(c, 'Aujourd’hui');
  await c.getByRole('link', { name: /^Personnel/ }).click();
  await expect(c.locator('.item', { hasText: 'Yao' })).toContainText('reste 2 000 F');
  await c.locator('.item', { hasText: 'Yao' }).click();
  await expect(c.locator('[data-left]')).toBeVisible(); // on Yao's page, not the list (both have "Pay")
  await c.getByRole('button', { name: 'Payer un employé' }).click();
  await expect(sheet(c).locator('input[name=amount]')).toHaveValue('2 000');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('[data-left]')).toHaveText('0 F');
  await synced(c);
  await shot(c, '29-owner-worker');
  await tab(c, 'Finances');
  await expect(c.locator('[data-cash]')).toHaveText('15 500 F'); // 31 500 − 14 000 of fuel − 2 000 of wages
  await expect(c.locator('.content')).toContainText('Paie · Yao');
  // What the staff cost this month, on its own line.
  await expect(c.locator('[data-staff-cost]')).toContainText('Personnel, ce mois-ci');
  await expect(c.locator('[data-staff-cost]')).toContainText('Payé 2 000 F');
  await c.locator('[data-staff-cost]').scrollIntoViewIfNeeded();
  await shot(c, '31b-owner-staff-cost');
  // The monthly financial report opens from Finances.
  await expect(c.locator('[data-report-link]')).toContainText('Rapport financier du mois');
  await tab(c, 'Aujourd’hui');
  await c.getByRole('link', { name: /^Eau et carburant/ }).click();
  await expect(c.locator('[data-fuel]')).toHaveText('17 L');
  await c.locator('[data-f]', { hasText: '3 polytank(s)' }).click();
  await expect(sheet(c)).toContainText('Carburant par polytank1 L');
  await expect(sheet(c)).toContainText('Coût du carburant2 100 F');
  await c.keyboard.press('Escape');
  // Fuel control: without the generator's litres per hour, the owner is sent to the settings.
  await expect(c.locator('.content')).toContainText('indiquez la consommation du générateur');
  await c.getByRole('link', { name: /indiquez la consommation du générateur/ }).click();
  await c.locator('[data-section=generator]').click();
  await sheet(c).locator('input[name=generator_model]').fill('Honda GX160');
  await sheet(c).locator('input[name=generator_l_per_hour]').fill('1,2');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('[data-section=generator]')).toContainText('1,2');
  await synced(c);
  await c.goBack();
  // 2 h × 1.2 L = 2.4 L expected; 3 L declared is 25 % above. 20 L bought − 2.4 L = 17.6 L.
  await expect(c.locator('[data-should]')).toHaveText('17,6 L');
  await expect(c.locator('[data-checks]')).toContainText('3 L déclarés pour 2,4 L attendus (+25 %)');
  await shot(c, '30-owner-water');
  // The manager doesn't receive the litres per hour: no control on his phone.
  await syncNow(b);
  await tab(b, 'Aujourd’hui');
  await b.getByRole('link', { name: /^Eau et carburant/ }).click();
  await expect(b.locator('.content')).not.toContainText('Contrôle du carburant');
  await expect(b.locator('.content')).not.toContainText('2,4 L');
  await b.goBack();

  // ---------- the farm's settings straight from Account; the livestock's small buttons ----------
  await tab(c, 'Compte');
  await expect(c.locator('[data-lang=kbp]')).toHaveCount(1);
  await c.locator('[data-farm-settings]').click();
  await expect(c.locator('#title')).toHaveText('Réglages, SEPOPO Farm');
  // The languages offered on the farm: the owner removes Kabiyè (his choice, 06/12/2026).
  await c.locator('[data-section=general]').click();
  await sheet(c).getByRole('checkbox', { name: 'Kabɩyɛ' }).uncheck();
  await shot(c, '39c-owner-farm-languages');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('[data-section=general]')).toContainText('Langues proposéesFrançais, Eʋegbe, English');
  await c.locator('#back').click();
  await expect(c.locator('#title')).toHaveText('Compte');
  await expect(c.locator('[data-lang=kbp]')).toHaveCount(0);
  await expect(c.locator('[data-lang=ee]')).toHaveCount(1);
  await tab(c, 'Élevage');
  await expect(c.locator('[data-tools]')).toContainText('Sites');
  await expect(c.locator('[data-tools]')).toContainText('Eau');
  await shot(c, '39d-owner-animals-tools');

  // ---------- the owner's dashboard and the weekly report (the manager has none) ----------
  await tab(b, 'Aujourd’hui');
  await expect(b.locator('[data-board]')).toHaveCount(0);
  await shot(b, '01c-manager-today-todo');
  await tab(c, 'Aujourd’hui');
  await c.locator('[data-board]').click();
  await expect(c.locator('#title')).toHaveText('Tableau de bord');
  await expect(c.locator('[data-control]')).toContainText('Contrôle du samedi'); // the control is in the dashboard
  await expect(c.locator('.stat').first()).toContainText('15 500 F');
  await expect(c.locator('[data-margins]')).toContainText('Toute la ferme');
  const report = c.locator('[data-report]');
  await expect(report).toContainText(' — semaine du ');
  await expect(report).toContainText('Argent du gérant : 15 500 F');
  await expect(c.getByRole('link', { name: 'Partager sur WhatsApp' })).toHaveAttribute('href', /^https:\/\/wa\.me\/\?text=.+%E2%80%94%20semaine%20du/);
  await shot(c, '31-owner-board');
  // The losses of the last 30 days: the manager's death, with its cause.
  const losses = c.locator('[data-losses]');
  await expect(losses).toContainText('Coup de chaleur');
  await expect(report).toContainText('PERTES');
  await losses.scrollIntoViewIfNeeded();
  await shot(c, '31b-owner-losses');
  await report.scrollIntoViewIfNeeded();
  await shot(c, '32-owner-report');

  // ---------- what the app brings: the owner gives its value and the figures before ----------
  await c.getByRole('link', { name: /Mesurer ce que l’application rapporte/ }).click();
  await expect(c.locator('#title')).toHaveText('Réglages, SEPOPO Farm');
  await c.locator('[data-section=roi]').click();
  await sheet(c).locator('input[name=roi_tool_cost_year]').fill('100000');
  await sheet(c).locator('input[name=roi_base_feed_loss_bags]').fill('1');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('[data-section=roi]')).toContainText('100 000 F');
  await c.goBack();
  await expect(c.locator('#title')).toHaveText('Tableau de bord');
  await expect(c.locator('[data-roi-ratio]')).toContainText('Pour 1 F de valeur de l’application');
  await expect(c.locator('[data-roi]')).toContainText('Anciennes dettes clients récupérées');
  await expect(c.locator('[data-roi]')).toContainText('Il faut au moins deux comptages du stock'); // one feed count so far
  await expect(c.locator('#toast')).not.toHaveClass(/\bshow\b/, { timeout: 10000 });
  await c.locator('[data-roi]').scrollIntoViewIfNeeded();
  await shot(c, '32b-owner-tool-return');

  // ---------- the monthly accounting report: charts, Excel file, print ----------
  await c.getByRole('link', { name: 'Rapport comptable du mois' }).click();
  await expect(c.locator('#title')).toHaveText('Rapport comptable');
  await expect(c.locator('.content')).toContainText('Indiquez l’e-mail du comptable'); // none set yet
  await c.locator('[data-month]').click();
  await sheet(c).locator('[data-v]').first().click(); // this month: what was recorded above
  await expect(c.locator('.acc-paper svg.chart')).toHaveCount(3); // months, staff, cash
  await expect(c.locator('.acc-kpis')).toContainText('Résultat');
  await expect(c.locator('[data-site-chart]').first()).toBeVisible();
  await expect(c.locator('.acc-ops tbody tr').first()).toBeVisible();
  const [file] = await Promise.all([c.waitForEvent('download'), c.locator('[data-excel]').click()]);
  expect(file.suggestedFilename()).toMatch(/^comptes-sepopo-farm-\d{4}-\d{2}\.csv$/);
  // The cash book: the money of the accounts after each operation.
  await expect(c.locator('.acc-ops thead', { hasText: 'Solde cumulé' })).toHaveCount(1);
  await expect(c.locator('.acc-ops tbody', { hasText: 'Solde au début du mois' })).toHaveCount(1);
  await shot(c, '32c-owner-accounts');
  await c.locator('.c-hbars, .acc-paper h4:has-text("Recettes par catégorie")').first().scrollIntoViewIfNeeded();
  await shot(c, '32d-owner-accounts-charts');
  await c.locator('[data-site-chart]').first().scrollIntoViewIfNeeded();
  await shot(c, '32f-owner-accounts-sites-staff');
  await c.emulateMedia({ media: 'print' });
  await c.screenshot({ path: `${SHOTS}/32e-owner-accounts-print.png`, fullPage: true });
  await c.emulateMedia({ media: 'screen' });
  await c.goBack();
  await expect(c.locator('#title')).toHaveText('Tableau de bord');

  // ---------- registers made from what is recorded: herd movements, vet pharmacy ----------
  await c.evaluate(() => (location.hash = '#/register/herd'));
  await expect(c.locator('#title')).toHaveText('Registre des mouvements du cheptel');
  await c.locator('[data-period]').click();
  await sheet(c).locator('[data-v="all"]').click();
  await expect(c.locator('.herd-table tbody tr').first()).toBeVisible();
  const [herdFile] = await Promise.all([c.waitForEvent('download'), c.locator('[data-excel]').click()]);
  expect(herdFile.suggestedFilename()).toMatch(/^mouvements-cheptel-.+\.csv$/);
  await shot(c, '32g-owner-herd-register');
  await c.evaluate(() => (location.hash = '#/register/pharmacy'));
  await expect(c.locator('#title')).toHaveText('Stock de la pharmacie vétérinaire');
  await shot(c, '32h-owner-pharmacy');
  await c.goBack();
  await c.goBack();
  await expect(c.locator('#title')).toHaveText('Tableau de bord');

  // ---------- eggs taken to town: sales at the town price, transport, the return ----------
  await tab(c, 'Stock');
  await c.getByRole('button', { name: 'Tous les produits' }).click();
  await c.locator('a.card.item', { hasText: 'Œufs' }).first().click();
  await c.locator('[data-trip]').click();
  await sheet(c).locator('input[name=quantity]').fill('10');
  await sheet(c).locator('[name=note]').fill('Marché de Lomé');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('[data-trips] .row')).toHaveCount(1);
  await c.locator('[data-trips] .row').first().click();
  await expect(c.locator('#title')).toHaveText('Sortie pour la ville');
  await c.locator('[data-sale]').click();
  await sheet(c).locator('input[name=quantity]').fill('8');
  await sheet(c).locator('input[name=unit_price]').fill('2500');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('[data-result]')).toContainText('20 000 F');
  await c.locator('[data-cost-add]').click();
  await sheet(c).getByRole('button', { name: 'De ma poche' }).click();
  await sheet(c).locator('input[name=amount]').fill('2000');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('[data-result]')).toContainText('18 000 F'); // net: sales − transport
  await c.locator('[data-back]').click();
  await sheet(c).locator('input[name=returned]').fill('1');
  await expect(sheet(c).locator('[data-left]')).toContainText('Il manquera 1');
  await sheet(c).getByRole('button', { name: 'Enregistrer le retour' }).click();
  await expect(c.locator('.callout.bad')).toContainText('Il manque 1');
  await shot(c, '32f-owner-trip');
  await c.locator('[data-result]').scrollIntoViewIfNeeded();
  await shot(c, '32g-owner-trip-result');
  await c.evaluate(() => (location.hash = '#/stock')); // several screens deep: back to the list
  await expect(c.locator('#title')).toHaveText('Stock');

  // ---------- collar labels with QR codes, and a scanned collar's link ----------
  await tab(c, 'Élevage');
  await c.locator('[data-labels]').click();
  await expect(c.locator('#title')).toHaveText('Étiquettes QR');
  const p2 = c.locator('.qr-label', { hasText: 'P24-02' });
  await expect(p2).toContainText('Rouge'); // the line colour, printed next to the number
  await expect(p2.locator('svg.qr')).toHaveAttribute('aria-label', 'P24-02');
  await expect(c.locator('[data-print]')).toContainText('Imprimer');
  await shot(c, '33-owner-labels');
  await c.evaluate(() => (location.hash = '#/q/p24-02'));
  await expect(c.locator('#title')).toHaveText('Animal P24-02');
  await c.evaluate(() => (location.hash = '#/q/X99-99'));
  await expect(c.locator('.content')).toContainText('Aucun animal ni lot « X99-99 »');

  // ---------- the admin sees the template ----------
  await tab(a, 'Fermes');
  await syncNow(a);
  await a.getByRole('link', { name: /Modèle/ }).click();
  await expect(a.locator('#title')).toHaveText('Modèle des fermes');
  await shot(a, '18-admin-template');

  // ---------- a phone whose date is wrong: a warning, and what the server refuses is kept ----------
  await B.setOffline(false);
  await syncNow(b);
  await b.clock.install({ time: new Date(Date.now() + 5 * 86400000) });
  await b.goto('/#/today');
  await expect(b.locator('#title')).toHaveText('Aujourd’hui');
  await syncNow(b);
  await expect(b.locator('#clock-warn')).toContainText('La date du téléphone est fausse');
  await b.locator('[data-work^="rain:"]').click();
  await sheet(b).locator('select[name=strength]').selectOption('light');
  await confirm();
  await syncNow(b);
  await tab(b, 'Compte');
  await expect(b.locator('.content')).toContainText('Changements refusés (1)');
  await expect(b.locator('.content')).toContainText('Pluie');
  await b.locator('[data-clear-refused]').scrollIntoViewIfNeeded();
  await shot(b, '34-manager-wrong-date');
  await b.locator('[data-clear-refused]').click();
  await expect(b.locator('.content')).not.toContainText('Changements refusés');

  // ---------- Today reminds the manager of the eggs to record (a laying batch) ----------
  await B.setOffline(true);
  await local(b, async () => {
    const { openDb, getAll, put } = await import('/js/db.js');
    const { today } = await import('/js/format.js');
    await openDb();
    const farm = (await getAll('farms'))[0];
    const batch = (await getAll('batches')).find((x) => x.code === 'PC-2026-01');
    const d = new Date(`${today()}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 1);
    await put('farms', { ...farm, module_layers: 1 });
    await put('egg_collections', { id: crypto.randomUUID(), farm_id: farm.id, batch_id: batch.id, date: d.toISOString().slice(0, 10), eggs_collected: 10, eggs_broken: 0, deleted: 0, seq: 0 });
  });
  await tab(b, 'Stock');
  await tab(b, 'Aujourd’hui');
  const eggTodo = b.locator('[data-egg-batch]');
  await expect(eggTodo).toContainText('Ramassage des œufs');
  await expect(eggTodo).toContainText('PC-2026-01');
  await eggTodo.click();
  await expect(sheet(b)).toContainText('PC-2026-01');
  await b.keyboard.press('Escape');

  // ---------- « Où trouver… ? »: the owner looks for a button, the manager too, offline ----------
  await tab(c, 'Aujourd’hui');
  await c.locator('#find').click();
  await expect(sheet(c)).toContainText('Tout ce que vous pouvez faire');
  await sheet(c).getByLabel('Que voulez-vous faire ?').fill('ajouté un sitte'); // accent and typo forgiven
  const firstHit = sheet(c).locator('[data-go]').first();
  await expect(firstHit).toContainText('Ajouter un site');
  await expect(firstHit).toContainText('Compte › Réglages de la ferme › Sites et logements › Nouveau site');
  await shot(c, '40-owner-find');
  await firstHit.click();
  await expect(c.locator('#title')).toHaveText('Sites et logements');
  await expect(c.locator('#toast')).toContainText('Ensuite : Nouveau site');
  await expect(c.locator('#fab')).toContainText('Nouveau site');

  // The manager only finds what he may do: no farm settings, no dashboard.
  await b.locator('#find').click();
  const search = sheet(b).getByLabel('Que voulez-vous faire ?');
  await search.fill('site');
  await expect(sheet(b)).not.toContainText('Ajouter un site');
  await search.fill('tableau de bord');
  await expect(sheet(b)).not.toContainText('Voir le tableau de bord');
  await search.fill('vacin');
  await expect(sheet(b).locator('[data-go]').first()).toContainText('Noter un vaccin');
  await shot(b, '40b-manager-find');
  await search.press('Enter');
  await expect(b.locator('#title')).toHaveText('Élevage');
  await expect(b.locator('#toast')).toContainText('Ensuite : Ajouter un événement › Vaccin');

  // ---------- day labourers' task: photos with the phone's position, paid after the owner's approval ----------
  await b.clock.setSystemTime(new Date()); // the phone's date put right again
  await B.grantPermissions(['geolocation']);
  await B.setGeolocation({ latitude: 6.5372, longitude: 1.2135 }); // on the farm
  await B.setOffline(true);
  await tab(b, 'Aujourd’hui');
  await b.locator('[data-work^="tasks:"]').click();
  await expect(b.locator('#title')).toHaveText('Tâches des journaliers');
  await b.locator('[data-new]').click();
  await sheet(b).locator('input[name=title]').fill('Sarcler la parcelle B');
  await sheet(b).locator('select[name=cycle_id]').selectOption({ label: `MAIS-${todayIso.slice(0, 4)}-1` }); // the maize field: its crop goes with it
  await sheet(b).locator('input[name=quantity]').fill('2000');
  await sheet(b).locator('input[name=unit]').fill('m²');
  await sheet(b).locator('input[name=price]').fill('12000');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b)).toContainText('Prenez la photo avant de commencer');
  await sheet(b).locator('input[data-proof]').setInputFiles(bigImage(800, 600, 'avant.bmp'));
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(b.locator('#title')).toHaveText('Sarcler la parcelle B');
  await expect(b.locator('.content')).toContainText('En cours');
  await b.getByRole('button', { name: 'Présences sur cette tâche' }).click();
  await sheet(b).locator('[data-newname]').fill('Afi');
  await sheet(b).locator('[data-addw]').click();
  await sheet(b).locator('.row.roll', { hasText: 'Koffi' }).getByRole('button', { name: '½' }).click(); // already ½ day today
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b)).toContainText('Prenez la photo du groupe au travail');
  await sheet(b).locator('input[data-proof]').setInputFiles(bigImage(800, 600, 'groupe.bmp'));
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(b.locator('#toast')).toContainText('2 présence(s) enregistrée(s)');
  await expect(b.locator('.content')).toContainText('Journaliers (1,5 jour(s))');
  // The photo after is taken 2.5 km away.
  await B.setGeolocation({ latitude: 6.56, longitude: 1.2135 });
  await b.getByRole('button', { name: 'Tâche finie : photo après' }).click();
  await sheet(b).locator('input[data-proof]').setInputFiles(bigImage(800, 600, 'apres.bmp'));
  await sheet(b).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(b.locator('.content')).toContainText('en attente de la validation du propriétaire');
  await shot(b, '41-manager-task');
  await B.setOffline(false);
  await synced(b);
  await tab(b, 'Compte');
  await expect(b.locator('.content')).not.toContainText('Changements refusés');

  await syncNow(c);
  await c.evaluate(() => (location.hash = '#/control'));
  // The day labourers: the manager's roll call with its group photo, side by side.
  await expect(c.locator('[data-roll-days]')).toContainText('2 présent(s)');
  await expect(c.locator('[data-staff-checks]')).toContainText('Yao : pas de photo du visage');
  await c.locator('[data-roll-days] .row').first().click();
  await expect(sheet(c)).toContainText('Notés présents (2)');
  await expect(sheet(c).locator('.tile[data-att]')).toHaveCount(1);
  await shot(c, '41b-owner-roll-call-photo');
  await c.keyboard.press('Escape');
  await expect(c.locator('[data-tasks]')).toContainText('Sarcler la parcelle B');
  await c.locator('[data-tasks] .row').first().click();
  await expect(c.locator('#title')).toHaveText('Sarcler la parcelle B');
  await expect(c.locator('[data-flags]')).toContainText('Photo après : prise à 2');
  await expect(c.locator('[data-flags]')).toContainText('Photos avant et après prises à');
  await expect(c.locator('.content')).toContainText(/\d+ m de la ferme/);
  await shot(c, '42-owner-task-review');
  await c.getByRole('button', { name: 'Valider' }).click();
  await sheet(c).getByRole('button', { name: 'Valider' }).click();
  await expect(c.locator('.content')).toContainText('Tâche validée par le propriétaire');
  // The agreed 12 000 F is shared by days: Afi 1 day = 8 000 F, Koffi ½ day = 4 000 F.
  await c.locator('.row', { hasText: 'Afi' }).getByRole('button', { name: 'Payer' }).click();
  await expect(sheet(c).locator('input[name=amount]')).toHaveValue('8 000');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('.row', { hasText: 'Afi' })).toContainText('Payé');
  await expect(c.locator('.row', { hasText: 'Koffi' })).toContainText('reste 4 000 F');
  await shot(c, '43-owner-task-approved');
  await synced(c);
  // The field's page counts its labour: 12 000 F on 2 500 m² = 48 000 F per hectare.
  await tab(c, 'Cultures');
  await c.getByText(`MAIS-${todayIso.slice(0, 4)}-1`).first().click();
  await expect(c.locator('[data-labour]')).toContainText('Sarcler la parcelle B');
  await expect(c.locator('[data-labour]')).toContainText('48 000 F');
  await c.locator('[data-labour]').scrollIntoViewIfNeeded();
  await shot(c, '44-owner-field-labour');

  // ---------- harvests in store: two stores, a harvest with its photo, a transfer, a product that spoils ----------
  await local(c, async () => {
    const { openDb, getAll } = await import('/js/db.js');
    await openDb();
    location.hash = `#/settings/${(await getAll('farms')).find((f) => f.name === 'SEPOPO Farm').id}/plots`;
  });
  await expect(c.locator('#title')).toHaveText('Sites et logements');
  for (const store of ['Grenier', 'Magasin Lomé']) {
    await c.getByRole('button', { name: 'Ajouter dans Zone chèvres' }).click();
    await sheet(c).locator('input[name=name]').fill(store);
    await sheet(c).locator('select[name=kind]').selectOption('store');
    await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
    await expect(c.locator('.content')).toContainText(store);
  }
  // Maize grain keeps one day here (to see the alert).
  await local(c, async () => {
    const { openDb, getAll } = await import('/js/db.js');
    const { mutate } = await import('/js/sync.js');
    await openDb();
    const grain = (await getAll('items')).find((i) => i.name === 'Maïs grain');
    await mutate('items', grain.id, { keeps_days: 1 });
  });
  await synced(c);
  await syncNow(b);
  await tab(b, 'Cultures');
  await b.getByText(`MAIS-${todayIso.slice(0, 4)}-1`).first().click();
  await b.getByRole('button', { name: 'Récolte' }).click();
  await sheet(b).locator('input[name=quantity]').fill('2');
  await sheet(b).locator('select[name=store_id]').selectOption({ label: 'Grenier' });
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b)).toContainText('Prenez la photo de la récolte');
  await sheet(b).locator('input[data-proof]').setInputFiles(bigImage(800, 600, 'tas.bmp'));
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(b.locator('#toast')).toContainText('Récolte');
  await tab(b, 'Stock');
  await b.locator('.item', { hasText: 'Maïs grain' }).click();
  await b.locator('[data-add]').click();
  await sheet(b).getByRole('button', { name: 'Transfert entre magasins' }).click();
  await sheet(b).locator('input[name=quantity]').fill('1');
  await sheet(b).locator('select[name=store_id]').selectOption({ label: 'Grenier' });
  await sheet(b).locator('select[name=to_store_id]').selectOption({ label: 'Magasin Lomé' });
  await sheet(b).locator('input[data-proof]').setInputFiles(bigImage(800, 600, 'sac.bmp'));
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(b.locator('[data-stores]')).toContainText('Grenier');
  await expect(b.locator('[data-stores]')).toContainText(/Magasin Lomé.*20 kg/);
  await expect(b.locator('[data-stores]')).toContainText('Les plus anciens se gardent jusqu’au');
  await b.locator('[data-stores]').scrollIntoViewIfNeeded();
  await shot(b, '45-manager-stock-by-store');
  await tab(b, 'Aujourd’hui');
  await expect(b.locator('[data-spoil]').first()).toContainText('Maïs grain');
  await b.evaluate(() => document.querySelector('[data-spoil]')?.scrollIntoView({ block: 'center' }));
  await shot(b, '46-manager-spoil-alert');
  await synced(b);
  // The owner sees the harvest photographed 2.5 km away in the Saturday control.
  await syncNow(c);
  await c.evaluate(() => (location.hash = '#/control'));
  await expect(c.locator('[data-harvest-control]')).toContainText('photo de la récolte prise à');
  await c.evaluate(() => document.querySelector('[data-harvest-control]')?.scrollIntoView({ block: 'center' }));
  await shot(c, '47-owner-harvest-control');

  // ---------- sale prices: the owner's reference, a market price, a sale under it with its reason ----------
  await tab(c, 'Stock');
  await c.locator('.item', { hasText: 'Maïs grain' }).click();
  await expect(c.locator('[data-prices]')).toContainText('4 000 F'); // the product's own reference
  await c.getByRole('button', { name: 'Fixer un prix de référence' }).click();
  await expect(sheet(c).locator('select[name=unit_id] option:checked')).toHaveText('bassine');
  await sheet(c).locator('input[name=price]').fill('5000');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('#toast')).toContainText('Prix de référence enregistré');
  await expect(c.locator('[data-prices]')).toContainText('5 000 F');
  await expect(c.locator('[data-prices]')).toContainText('Fixé par le propriétaire');
  await c.getByRole('button', { name: 'Noter un prix du marché' }).click();
  await sheet(c).locator('input[name=price]').fill('6000');
  await sheet(c).locator('input[name=place]').fill('Badja');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('#toast')).toContainText('Prix du marché noté');
  await expect(c.locator('[data-curve]')).toContainText('6 000 F');
  await expect(c.locator('#toast.show')).toHaveCount(0, { timeout: 6000 });
  await c.evaluate(() => document.querySelector('[data-prices]')?.scrollIntoView({ block: 'start' }));
  await shot(c, '48-owner-item-prices');
  await synced(c);

  await syncNow(b);
  await tab(b, 'Ma caisse');
  await b.locator('[data-tile=sale]').click();
  await sheet(b).locator('select[name=item_id]').selectOption({ label: 'Maïs grain' });
  await expect(sheet(b).locator('input[name=unit_price]')).toHaveValue('5 000');
  await expect(sheet(b).locator('[data-ref]')).toHaveText('Prix de référence : 5 000 F');
  await expect(sheet(b).locator('textarea[name=low_price_reason], input[name=low_price_reason]')).toBeHidden();
  await sheet(b).locator('input[name=quantity]').fill('1');
  await sheet(b).locator('input[name=unit_price]').fill('4000');
  await expect(sheet(b).locator('[data-ref]')).toContainText('20 % en dessous');
  await sheet(b).locator('select[name=store_id]').selectOption({ label: 'Grenier' });
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b).locator('.form-error')).toHaveText('Prix sous la référence (5 000 F) : dites pourquoi');
  await sheet(b).locator('[name=low_price_reason]').fill('Maïs un peu mouillé');
  await sheet(b).locator('[name=low_price_reason]').scrollIntoViewIfNeeded();
  await shot(b, '49-manager-sale-under-price');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(b.locator('#toast')).toContainText('Vente enregistrée');
  await synced(b);

  // The owner sees it, with the reason, in the Saturday control.
  await syncNow(c);
  await c.evaluate(() => (location.hash = '#/control'));
  await expect(c.locator('[data-low-prices]')).toContainText('Maïs grain vendu 4 000 F au lieu de 5 000 F (-20 %)');
  await expect(c.locator('[data-low-prices]')).toContainText('Raison : Maïs un peu mouillé');
  await c.evaluate(() => document.querySelector('[data-low-prices]')?.scrollIntoView({ block: 'center' }));
  await shot(c, '50-owner-sales-under-price');

  // ---------- machines: the owner's sheet, a breakdown with its photo, the repair ----------
  await tab(c, 'Aujourd’hui');
  await expect(c.getByRole('link', { name: /^Machines et matériel/ })).toContainText('Aucune machine notée');
  await c.getByRole('link', { name: /^Machines et matériel/ }).click();
  await c.locator('[data-new]').click();
  await sheet(c).locator('input[name=name]').fill('Broyeuse');
  await sheet(c).locator('select[name=kind]').selectOption({ label: 'Broyeuse ou moulin' });
  await expect(sheet(c).locator('select[name=store_id] option', { hasText: 'Champ 1' })).toHaveCount(0);
  await sheet(c).locator('select[name=store_id]').selectOption({ label: 'Grenier' });
  await sheet(c).locator('input[name=l_per_hour]').fill('1');
  await sheet(c).locator('input[name=service_every_days]').fill('30');
  await sheet(c).locator('input[name=service_what]').fill('Graisser, changer les lames');
  await sheet(c).locator('input[name=opening_value]').fill('150000');
  await sheet(c).locator('input[data-proof]').setInputFiles(bigImage(800, 600, 'broyeuse.bmp'));
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await expect(c.locator('#toast')).toContainText('Machine ajoutée');
  await expect(c.locator('.detail-title')).toContainText('Broyeuse');
  await expect(c.locator('[data-machine-money]')).toContainText('150 000 F');
  await expect(c.locator('.content')).toContainText('Grenier');
  await synced(c);
  await shot(c, '51-owner-machine');

  await syncNow(b);
  await tab(b, 'Aujourd’hui');
  await expect(b.getByRole('link', { name: /^Machines et matériel/ })).toContainText('1 machine(s), toutes en marche');
  await b.getByRole('link', { name: /^Machines et matériel/ }).click();
  await expect(b.locator('[data-new]')).toHaveCount(0); // the owner adds the machines
  await b.locator('.item', { hasText: 'Broyeuse' }).click();
  await expect(b.locator('[data-machine-money]')).toHaveCount(0); // its value is the owner's
  await b.locator('[data-act=breakdown]').click();
  await sheet(b).locator('textarea[name=note]').fill('La courroie a cassé');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b).locator('.form-error')).toHaveText('Prenez une photo (la panne, ou l’endroit où elle était rangée)');
  await sheet(b).locator('input[data-proof]').setInputFiles(bigImage(800, 600, 'courroie.bmp'));
  await shot(b, '52-manager-machine-breakdown');
  await confirm();
  await expect(b.locator('#toast')).toContainText('Panne signalée');
  await expect(b.locator('.callout.bad')).toContainText('En panne depuis le');
  await expect(b.locator('.callout.bad')).toContainText('La courroie a cassé');
  await shot(b, '53-manager-machine-broken');
  await b.locator('[data-act=repaired]').click();
  await sheet(b).locator('input[name=cost]').fill('12000');
  await sheet(b).locator('select[name=account_id]').selectOption({ label: 'Caisse espèces' });
  await sheet(b).locator('textarea[name=note]').fill('Courroie neuve, mécanicien de Badja');
  await confirm();
  await expect(b.locator('#toast')).toContainText('Réparation notée');
  await expect(b.locator('.callout.bad')).toHaveCount(0);
  await expect(b.locator('[data-events]')).toContainText('Réparée');
  await expect(b.locator('[data-events]')).toContainText('12 000 F');
  await synced(b);

  // The owner: the repair in the machine's costs and in the cash book.
  await syncNow(c);
  await c.evaluate(() => (location.hash = '#/machines'));
  await c.locator('.item', { hasText: 'Broyeuse' }).click();
  await expect(c.locator('[data-machine-money]')).toContainText('12 000 F');
  await expect(c.locator('[data-events]')).toContainText('Panne');
  await shot(c, '54-owner-machine-history');
  await tab(c, 'Finances');
  await expect(c.locator('.content')).toContainText('Réparée · Broyeuse');

  // ---------- weight tracking: a weighing far under the expected weight, explained ----------
  await syncNow(b);
  await tab(b, 'Élevage');
  await b.locator('.item', { hasText: 'PC-2026-01' }).click();
  await b.getByRole('button', { name: 'Ajouter un événement' }).click();
  await sheet(b).getByRole('button', { name: 'Pesée', exact: true }).click();
  await expect(sheet(b).locator('select[name=growth_cause]')).toBeHidden(); // asked only when the weight is low
  await sheet(b).locator('input[name=average_weight_kg]').fill('0,2');
  await expect(sheet(b).locator('[data-growth-low]')).toContainText(/^0,2 kg, c’est -\d+ % sous les [\d,]+ kg attendus à cet âge/);
  await sheet(b).locator('input[data-proof]').setInputFiles(bigImage(800, 600, 'balance2.bmp'));
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await expect(sheet(b).locator('.form-error')).toHaveText('Le poids est bien en dessous du poids attendu : choisissez pourquoi');
  await sheet(b).locator('select[name=growth_cause]').selectOption({ label: 'Chaleur' });
  await sheet(b).locator('textarea[name=growth_note]').fill('Trois jours très chauds');
  await shot(b, '55-manager-weighing-low');
  await sheet(b).getByRole('button', { name: 'Continuer' }).click();
  await sheet(b).getByRole('button', { name: 'C’est juste, enregistrer' }).click();
  await expect(b.locator('#toast')).toContainText('Événement enregistré');
  await expect(b.locator('[data-weight-chart] svg.chart')).toHaveCount(1);
  await expect(b.locator('[data-weight-chart] rect.c-ctl')).toHaveCount(0); // the owner's controls are his
  await synced(b);
  // The owner: the curve with his control weighing, the manager's explanation, the month.
  await syncNow(c);
  await tab(c, 'Élevage');
  await c.locator('.item', { hasText: 'PC-2026-01' }).click();
  await expect(c.locator('[data-weight-chart] rect.c-ctl')).toHaveCount(1);
  await expect(c.locator('[data-weight-chart] circle.c-dot')).toHaveCount(2);
  await expect(c.locator('[data-why]')).toContainText('Explication du gérant : Chaleur · Trois jours très chauds');
  await c.locator('[data-weight-chart]').scrollIntoViewIfNeeded();
  await shot(c, '56-owner-weight-curve');
  await c.evaluate(() => (location.hash = '#/accounts'));
  await c.locator('[data-month]').click();
  await sheet(c).locator('[data-v]').first().click(); // this month
  await expect(c.locator('[data-weights-month]')).toContainText('PC-2026-01');
  await expect(c.locator('[data-weights-month]')).toContainText('Chaleur');
  const [weights] = await Promise.all([c.waitForEvent('download'), c.locator('[data-weights-csv]').click()]);
  expect(weights.suggestedFilename()).toMatch(/^pesees-sepopo-farm-\d{4}-\d{2}\.csv$/);
  await c.locator('[data-weights-month]').scrollIntoViewIfNeeded();
  await shot(c, '57-owner-weights-month');

  expect(errors).toEqual([]);
  await A.close();
  await B.close();
  await C.close();
});
