// Three phones: the admin's, the manager's and the owner's. The manager records a death,
// a weighing and a photo offline while the admin changes the same batch; everything
// meets once the manager reconnects. The owner adapts the farm's settings and lists,
// checks a couple of pigs, records the mating and the birth, weighs the broilers
// himself; the manager reports an error offline and the owner corrects it and answers.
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
function bigImage() {
  const w = 2000;
  const h = 1500;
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
  return { name: 'sacs.bmp', mimeType: 'image/bmp', buffer: b };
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
  test.setTimeout(300000);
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
  await expect(a.locator('#title')).toHaveText('Animaux');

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
    await tab(a, 'Animaux');
    await fab(a);
    await sheet(a).getByRole('button', { name: 'Nouveau lot' }).click();
    await sheet(a).getByRole('button', { name: farm }).click();
    const s = sheet(a);
    await s.locator('select[name=species_id]').selectOption({ label: 'Poulet de chair' });
    await s.locator('input[name=code]').fill(code);
    await s.locator('input[name=arrival_date]').fill(arrived);
    await s.locator('input[name=age_at_arrival_days]').fill('1');
    await s.locator('input[name=initial_headcount]').fill(String(heads));
    if (cost) await s.locator('input[name=purchase_cost]').fill(cost);
    await s.getByRole('button', { name: 'Enregistrer' }).click();
    await expect(a.locator('#title')).toHaveText(`Lot ${code}`);
  };
  await newBatch('SEPOPO Farm', 'PC-2026-01', 200, '150000');
  await expect(a.locator('[data-heads]')).toHaveText('200');
  // 10 days old: starter feed, 53 g a head (template rations) for 200 heads.
  await expect(a.locator('[data-ration]')).toHaveText('10,6 kg');
  await expect(a.locator('.content')).toContainText('150 000 F');
  await newBatch('Autre ferme', 'LOT-SECRET', 30);
  await tab(a, 'Animaux');
  await expect(a.locator('.item', { hasText: 'PC-2026-01' })).toContainText('200 têtes');
  await synced(a);
  await shot(a, '02-admin-animals');

  // ---------- manager signs in with a local phone number and PIN ----------
  await b.goto('/');
  await expect(b.getByRole('heading', { name: 'Connexion' })).toBeVisible();
  await b.getByLabel('Téléphone ou e-mail').fill(manager.phone);
  await b.getByLabel('Code PIN ou mot de passe').fill(manager.pin);
  await b.getByRole('button', { name: 'Se connecter' }).click();
  await expect(b.locator('#title')).toHaveText('SEPOPO Farm');
  await synced(b);
  await expect(b.locator('.content')).toContainText('PC-2026-01');
  await expect(b.locator('.content')).not.toContainText('LOT-SECRET'); // only their farm
  await expect(b.locator('html')).toHaveAttribute('lang', 'fr');
  await shot(b, '03-manager-animals');

  // ---------- Ewe: missing texts fall back to French, never to key names ----------
  await tab(b, 'Compte');
  await b.getByRole('button', { name: 'Eʋegbe' }).click();
  await expect(b.locator('html')).toHaveAttribute('lang', 'ee');
  await expect(b.locator('#tabbar')).toContainText('Animaux');
  await expect(b.locator('#app')).not.toContainText(/\b(nav|sync|account|herd|enum)\.[a-z]/);
  await shot(b, '04-manager-ewe');
  await b.getByRole('button', { name: 'Français' }).click();
  await expect(b.locator('html')).toHaveAttribute('lang', 'fr');

  // ---------- manager goes offline and works: a death, a weighing, a photo ----------
  await B.setOffline(true);
  await tab(b, 'Animaux');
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
  });
  await expect(b.locator('[data-heads]')).toHaveText('197');
  await addEvent(b, 'Pesée', async (s) => s.locator('input[name=average_weight_kg]').fill('0,3'));
  await b.locator('input[data-upload=camera]').setInputFiles(bigImage());
  await expect(b.locator('.tile[data-att] .badge')).toHaveText('Pas envoyé');
  await expect(badge(b)).toHaveText(/Hors ligne, [1-9]\d* en attente/);
  const waiting = Number(await badge(b).getAttribute('data-waiting'));
  expect(waiting).toBe(4); // death, weighing, photo details, photo bytes
  // The manager can't change the batch: no editable rows, no delete.
  await expect(b.locator('[data-edit]')).toHaveCount(0);
  await expect(b.getByRole('button', { name: 'Supprimer le lot' })).toHaveCount(0);
  await shot(b, '05-manager-offline');

  // The photo was shrunk and re-encoded on the phone before being stored.
  const stored = await local(b, async () => {
    const { getAll } = await import('/js/db.js');
    const [blob] = await getAll('blobs');
    const [att] = await getAll('attachments');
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
  await expect(badge(b)).toHaveText(/Hors ligne, 4 en attente/);

  // Signing out is refused while work is unsent.
  await tab(b, 'Compte');
  await b.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(sheet(b)).toContainText('Travail pas encore envoyé');
  await shot(b, '06-signout-refused');
  await sheet(b).getByRole('button', { name: 'Annuler' }).click();

  // ---------- meanwhile the admin puts the batch in a building ----------
  await tab(a, 'Animaux');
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
  await tab(b, 'Animaux');
  await b.locator('.item', { hasText: 'PC-2026-01' }).click();
  await expect(b.locator('.detail-title')).toContainText('Poulailler 1');
  await expect(b.locator('.tile[data-att] .badge')).toHaveCount(0);

  await syncNow(a);
  await expect(a.locator('[data-heads]')).toHaveText('197');
  await expect(a.locator('.content')).toContainText('Coup de chaleur');
  await expect(a.locator('.content')).toContainText('0,3 kg en moyenne');
  await expect(a.locator('.tile[data-att] img')).toBeVisible(); // downloaded when the batch was opened
  await shot(a, '07-admin-sees-all');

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
  await expect(b.locator('#title')).toHaveText('SEPOPO Farm');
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
  await expect(c.locator('#title')).toHaveText('SEPOPO Farm');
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
  await c.getByRole('link', { name: /^Parcelles et bâtiments/ }).click();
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
    await tab(c, 'Animaux');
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
  await newAnimal('P24-02', 'male', (s) => s.locator('select[name=line_colour_id]').selectOption({ label: 'Rouge' }));
  await tab(c, 'Animaux');
  await c.getByRole('link', { name: /^Reproduction/ }).click();
  await c.getByRole('button', { name: 'Vérifier un couple' }).click();
  await sheet(c).locator('select[name=female_id]').selectOption({ label: 'P24-01' });
  await sheet(c).locator('select[name=male_id]').selectOption({ label: 'P24-02' });
  await expect(sheet(c).locator('.verdict')).toHaveText('Pas de lien de famille : couple autorisé');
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
  await expect(sheet(c)).toContainText('Couleur de lignée des petits : Rouge');
  await sheet(c).locator('select[name=sex0]').selectOption('male');
  await shot(c, '12-owner-birth');
  await sheet(c).getByRole('button', { name: 'Enregistrer les 3 petit(s)' }).click();
  await expect(c.locator('.content')).toContainText(`P${yy}-01, P${yy}-02, P${yy}-03`);
  await expect(c.locator('.callout')).toHaveCount(0); // nothing left to register

  // Found by the number on her collar.
  await tab(c, 'Animaux');
  await c.getByRole('button', { name: 'Chercher un numéro' }).click();
  await sheet(c).locator('input[name=q]').fill('p24-01');
  await sheet(c).getByRole('button', { name: 'Chercher' }).click();
  await expect(c.locator('#title')).toHaveText('Animal P24-01');

  // A son with his mother: refused.
  await tab(c, 'Animaux');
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
  await tab(c, 'Animaux');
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
  await tab(b, 'Animaux');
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

  // ---------- the admin sees the template ----------
  await tab(a, 'Fermes');
  await syncNow(a);
  await a.getByRole('link', { name: /Modèle/ }).click();
  await expect(a.locator('#title')).toHaveText('Modèle des fermes');
  await shot(a, '18-admin-template');

  expect(errors).toEqual([]);
  await A.close();
  await B.close();
  await C.close();
});
