// Three phones: the admin's, the manager's and the owner's. The manager works offline,
// the admin edits the same task meanwhile, and everything meets once the manager
// reconnects. Then the owner adapts the farm's settings and lists, the manager reports
// an error offline, and the owner corrects the record and answers.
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
  await expect(a.locator('#title')).toHaveText('Tâches');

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

  // ---------- admin creates tasks; amounts show as "125 000 F" ----------
  const newTask = async (title, farm, cost) => {
    await tab(a, 'Tâches');
    await fab(a);
    const s = sheet(a);
    await s.getByLabel('Que faut-il faire ?').fill(title);
    await s.locator('select[name=farm_id]').selectOption({ label: farm });
    if (cost) await s.getByLabel('Coût').fill(cost);
    await s.getByRole('button', { name: 'Ajouter la tâche' }).click();
    await expect(a.locator('.content')).toContainText(title);
  };
  await newTask('Nourrir les porcs', 'SEPOPO Farm', '125000');
  await newTask('Tâche secrète', 'Autre ferme');
  await expect(a.locator('.task', { hasText: 'Nourrir les porcs' })).toContainText('125 000 F');
  await synced(a);
  await shot(a, '02-admin-tasks');

  // ---------- manager signs in with a local phone number and PIN ----------
  await b.goto('/');
  await expect(b.getByRole('heading', { name: 'Connexion' })).toBeVisible();
  await b.getByLabel('Téléphone ou e-mail').fill(manager.phone);
  await b.getByLabel('Code PIN ou mot de passe').fill(manager.pin);
  await b.getByRole('button', { name: 'Se connecter' }).click();
  await expect(b.locator('#title')).toHaveText('SEPOPO Farm');
  await synced(b);
  await expect(b.locator('.content')).toContainText('Nourrir les porcs');
  await expect(b.locator('.content')).not.toContainText('Tâche secrète'); // only their farm
  await expect(b.locator('.content')).not.toContainText('125 000 F'); // cost is owner-only
  await expect(b.locator('html')).toHaveAttribute('lang', 'fr');
  await shot(b, '03-manager-tasks');

  // ---------- Ewe: missing texts fall back to French, never to key names ----------
  await tab(b, 'Compte');
  await b.getByRole('button', { name: 'Eʋegbe' }).click();
  await expect(b.locator('html')).toHaveAttribute('lang', 'ee');
  await expect(b.locator('#tabbar')).toContainText('Tâches');
  await expect(b.locator('#app')).not.toContainText(/\b(nav|sync|account|task)\.[a-z]/);
  await shot(b, '04-manager-ewe');
  await b.getByRole('button', { name: 'Français' }).click();
  await expect(b.locator('html')).toHaveAttribute('lang', 'fr');

  // ---------- manager goes offline and works ----------
  await B.setOffline(true);
  await tab(b, 'Tâches');
  await b.locator('.task', { hasText: 'Nourrir les porcs' }).click();
  await b.getByRole('button', { name: 'En cours' }).click();
  await b.locator('#composer textarea').fill('Sac 12 ouvert ce matin');
  await b.locator('#composer button[type=submit]').click();
  await b.locator('input[data-upload=camera]').setInputFiles(bigImage());
  await expect(b.locator('.tile[data-att] .badge')).toHaveText('Pas envoyé');
  await expect(badge(b)).toHaveText(/Hors ligne, [1-9]\d* en attente/);
  const waiting = Number(await badge(b).getAttribute('data-waiting'));
  expect(waiting).toBe(4); // status, comment, photo details, photo bytes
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
  await expect(b.locator('#title')).toHaveText('SEPOPO Farm');
  await expect(b.getByRole('button', { name: 'En cours' })).toHaveAttribute('aria-pressed', 'true');
  await expect(b.locator('.comment')).toContainText('Sac 12 ouvert ce matin');
  await expect(badge(b)).toHaveText(/Hors ligne, 4 en attente/);

  // Signing out is refused while work is unsent.
  await tab(b, 'Compte');
  await b.getByRole('button', { name: 'Se déconnecter' }).click();
  await expect(sheet(b)).toContainText('Travail pas encore envoyé');
  await shot(b, '06-signout-refused');
  await sheet(b).getByRole('button', { name: 'Annuler' }).click();

  // ---------- meanwhile the admin edits another field of the same task ----------
  await tab(a, 'Tâches');
  await a.locator('.task', { hasText: 'Nourrir les porcs' }).click();
  await a.getByRole('button', { name: /^Notes/ }).click();
  await sheet(a).locator('textarea[name=notes]').fill('Utiliser l’aliment croissance');
  await sheet(a).getByRole('button', { name: 'Enregistrer' }).click();
  await synced(a);

  // ---------- manager reconnects: both edits on both phones ----------
  await B.setOffline(false);
  await synced(b);
  await tab(b, 'Tâches');
  await b.locator('.task', { hasText: 'Nourrir les porcs' }).click();
  await expect(b.getByRole('button', { name: 'En cours' })).toHaveAttribute('aria-pressed', 'true');
  await expect(b.locator('.content')).toContainText('Utiliser l’aliment croissance');
  await expect(b.locator('.tile[data-att] .badge')).toHaveCount(0);

  await a.locator('#sync').click();
  await sheet(a).getByRole('button', { name: 'Envoyer maintenant' }).click();
  await a.locator('.backdrop').click({ position: { x: 10, y: 10 } });
  await synced(a);
  await expect(a.getByRole('button', { name: 'En cours' })).toHaveAttribute('aria-pressed', 'true');
  await expect(a.locator('.content')).toContainText('Utiliser l’aliment croissance');
  await expect(a.locator('.comment')).toContainText('Sac 12 ouvert ce matin');
  await expect(a.locator('.tile[data-att] img')).toBeVisible(); // downloaded when the task was opened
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

  // ---------- the manager reports an error, offline ----------
  await tab(b, 'Fermes');
  await expect(b.getByRole('link', { name: /Réglages de/ })).toHaveCount(0); // owners only
  await B.setOffline(true);
  await tab(b, 'Tâches');
  await b.locator('.task', { hasText: 'Nourrir les porcs' }).click();
  await b.getByRole('button', { name: 'Signaler une erreur' }).click();
  await sheet(b).locator('textarea[name=message]').fill('Il fallait écrire « Nourrir les porcelets »');
  await sheet(b).locator('input[name=proposed_value]').fill('Nourrir les porcelets');
  await shot(b, '12-manager-report');
  await sheet(b).getByRole('button', { name: 'Envoyer au propriétaire' }).click();
  await expect(b.locator('.flag-note')).toHaveText('Une erreur est signalée sur cette fiche');
  await expect(b.locator('.content')).toContainText('À traiter');
  await B.setOffline(false);
  await synced(b);

  // ---------- the owner corrects the record and answers ----------
  const syncNow = async (page) => {
    await page.locator('#sync').click();
    await sheet(page).getByRole('button', { name: 'Envoyer maintenant' }).click();
    await page.locator('.backdrop').click({ position: { x: 10, y: 10 } });
    await synced(page);
  };
  await tab(c, 'Fermes');
  await syncNow(c);
  await c.getByRole('link', { name: '1 erreur(s) signalée(s) à traiter' }).click();
  await expect(c.locator('#title')).toHaveText('Erreurs signalées');
  await c.locator('[data-report-id]').click();
  await expect(sheet(c)).toContainText('Nourrir les porcelets');
  await sheet(c).getByRole('link', { name: 'Ouvrir la fiche pour la corriger' }).click();
  await c.locator('[data-edit=title]').click();
  await sheet(c).locator('input[name=title]').fill('Nourrir les porcelets');
  await sheet(c).getByRole('button', { name: 'Enregistrer' }).click();
  await synced(c);
  await expect(c.locator('.hist').first()).toContainText('Titre : Nourrir les porcs → Nourrir les porcelets');
  await c.locator('[data-report-id]').click();
  await sheet(c).locator('select[name=status]').selectOption('corrected');
  await sheet(c).locator('textarea[name=answer]').fill('Corrigé, merci');
  await sheet(c).getByRole('button', { name: 'Enregistrer la réponse' }).click();
  await synced(c);
  await shot(c, '13-owner-history');

  // ---------- the manager sees the answer ----------
  await syncNow(b);
  await expect(b.locator('.detail-title')).toHaveText('Nourrir les porcelets');
  await expect(b.locator('.flag-note')).toHaveCount(0);
  await expect(b.locator('[data-report-id]')).toContainText('Réponse : Corrigé, merci');
  await expect(b.locator('.hist')).toHaveCount(0); // the history is for the owner
  await tab(b, 'Compte');
  await b.getByRole('link', { name: /Mes erreurs signalées/ }).click();
  await expect(b.locator('[data-report-id] .status')).toHaveText('Corrigé');
  await shot(b, '14-manager-answer');

  // ---------- the admin sees the template ----------
  await tab(a, 'Fermes');
  await syncNow(a);
  await a.getByRole('link', { name: /Modèle/ }).click();
  await expect(a.locator('#title')).toHaveText('Modèle des fermes');
  await shot(a, '15-admin-template');

  expect(errors).toEqual([]);
  await A.close();
  await B.close();
  await C.close();
});
