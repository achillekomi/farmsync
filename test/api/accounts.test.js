// The monthly accounting report: what it adds up, the Excel file, the page with its
// charts, who sets and sees the accountant's e-mail, and the e-mail of the 1st.
import { describe, it, expect } from 'vitest';
import { env, admin, push, mut, uuid, farmTeam, catalogId, call, pullAll, ofTable } from './helpers.js';
import { monthBounds, previousMonth, lastMonths, accountsCsv, accountsFileName } from '../../shared/accounting.js';
import { buildAccounts, monthlyAccountsJob } from '../../src/accounts.js';

const fakeMail = () => {
  const sent = [];
  return { sent, send: async (m) => (sent.push(m), { messageId: 'm1' }) };
};
const unbase64 = (s) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));

async function setup() {
  const a = await admin();
  const team = await farmTeam(a);
  const F = team.farm_id;
  const ids = {
    cash: await catalogId('money_accounts', F, 'Caisse espèces'),
    bank: await catalogId('money_accounts', F, 'Banque'),
    fuel: await catalogId('categories', F, 'Carburant'),
    feed: await catalogId('categories', F, 'Aliment bétail'),
    apport: await catalogId('categories', F, 'Apport du propriétaire'),
  };
  const entry = (date, account_id, direction, category_id, amount, extra = {}) => mut('cash_entries', uuid(), { farm_id: F, date, account_id, direction, category_id, amount, ...extra });
  const r = await push(team.owner, [
    entry('2026-10-15', ids.cash, 'in', ids.apport, 200000), // the month before
    entry('2026-11-02', ids.cash, 'in', ids.apport, 50000), // the owner's money: apart
    entry('2026-11-05', ids.cash, 'out', ids.feed, 30000, { reference: 'Sacs; "démarrage"' }),
    entry('2026-11-20', ids.bank, 'out', ids.fuel, 12000),
    entry('2026-11-30', ids.cash, 'out', ids.feed, 8000),
    entry('2026-12-01', ids.cash, 'out', ids.feed, 99999), // the month after
  ]);
  expect(r.body.rejected).toEqual([]);
  return { a, team, F, ids };
}

describe('accounting report', () => {
  it('months: bounds, the month before, the last months', () => {
    expect(monthBounds('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(monthBounds('2028-02').to).toBe('2028-02-29');
    expect(previousMonth('2026-01-01')).toBe('2025-12');
    expect(lastMonths('2026-02-14', 3)).toEqual(['2026-02', '2026-01', '2025-12']);
  });

  it('adds up the month by category, keeps the owner’s money apart, and makes the Excel file', async () => {
    const { team, F } = await setup();
    const farm = await env.DB.prepare('SELECT * FROM farms WHERE id = ?').bind(F).first();
    const { a, t, html, text } = await buildAccounts(env, farm, '2026-11');
    expect(a.operations.length).toBe(4);
    expect(a.totals.spending).toBe(50000);
    expect(a.totals.income).toBe(0);
    expect(a.totals.internalIn).toBe(50000);
    expect(a.spending).toEqual([
      { label: 'Aliment bétail', amount: 38000 },
      { label: 'Carburant', amount: 12000 },
    ]);
    const cash = a.accounts.find((x) => x.name === 'Caisse espèces');
    expect(cash).toMatchObject({ start: 200000, end: 212000 });
    // Who recorded it, by name.
    expect(a.operations[0].by).toBe(team.owner.user.name);
    const csv = accountsCsv(a, t);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain('"Sacs; ""démarrage"""');
    // The balance at the start of the month first, then the operations.
    expect(csv.split('\r\n')[1].split(';').slice(0, 2)).toEqual(['01/11/2026', 'Solde au début du mois']);
    expect(csv.split('\r\n')[2].split(';')[0]).toBe('02/11/2026');
    expect(accountsFileName({ ...a, farm: 'Ferme PAMÂ' })).toBe('comptes-ferme-pama-2026-11.csv');
    // The page: its charts, and what was typed escaped.
    expect(html).toContain('<svg');
    expect(html).toContain('Sacs; &quot;démarrage&quot;');
    expect(text).toContain('Aliment bétail : 38 000 F');
  });

  it('only the owner sets and sees the accountant’s e-mail', async () => {
    const { a, team, F } = await setup();
    expect((await push(team.manager, [mut('farms', F, { accountant_emails: 'compta@x.test' })])).body.rejected[0].code).toBe('forbidden');
    expect((await push(team.owner, [mut('farms', F, { accountant_emails: 'pas un mail' })])).body.rejected.length).toBe(1);
    expect((await push(team.owner, [mut('farms', F, { accountant_emails: 'compta@x.test' })])).body.rejected).toEqual([]);
    expect(ofTable((await pullAll(team.owner)).rows, 'farms').find((f) => f.id === F).accountant_emails).toBe('compta@x.test');
    expect(ofTable((await pullAll(team.manager)).rows, 'farms').find((f) => f.id === F).accountant_emails).toBeUndefined();
    expect(a).toBeTruthy();
  });

  it('on the 1st, last month goes to the accountant with the Excel and the charts; not on other days', async () => {
    const { a, team, F } = await setup();
    await push(team.owner, [mut('farms', F, { accountant_emails: 'compta@x.test', report_recipients: 'owner@farm.test' })]);
    await push(a, [mut('farms', F, { report_from: 'rapport@farm.efermes.com' })]);
    const EMAIL = fakeMail();
    expect(await monthlyAccountsJob({ ...env, EMAIL }, Date.UTC(2026, 11, 2, 18))).toEqual([]);
    const out = await monthlyAccountsJob({ ...env, EMAIL }, Date.UTC(2026, 11, 1, 18));
    expect(out.find((x) => x.farm_id === F)).toMatchObject({ sent: true, month: '2026-11' });
    const m = EMAIL.sent.find((x) => x.to.includes('compta@x.test'));
    expect(m.cc).toEqual(['owner@farm.test']);
    expect(m.from.email).toBe('rapport@farm.efermes.com');
    expect(m.subject).toContain('novembre 2026');
    expect(m.attachments.map((x) => x.type)).toEqual(['text/csv', 'text/html']);
    expect(unbase64(m.attachments[0].content)).toContain('Carburant');
    expect(unbase64(m.attachments[1].content)).toContain('<svg');
    expect(await env.FILES.get(`accounts/${F}/2026-11.csv`)).not.toBeNull();
  });

  it('“send now”: the owner only, a farm with an accountant, a real month', async () => {
    const { team, F } = await setup();
    const send = (who, body) => call('POST', '/api/accounts/send', { token: who.token, body });
    expect((await send(team.manager, { farm_id: F, month: '2026-11' })).status).toBe(403);
    expect((await send(team.owner, { farm_id: F, month: '2026-11' })).body.code).toBe('mail_no_accountant');
    await push(team.owner, [mut('farms', F, { accountant_emails: 'compta@x.test' })]);
    expect((await send(team.owner, { farm_id: F, month: '2026-13' })).status).toBe(400);
    expect((await send(team.owner, { farm_id: F, month: '2099-01' })).status).toBe(400);
    // No sender configured in the tests: refused with the reason.
    expect((await send(team.owner, { farm_id: F, month: '2026-11' })).body.code).toBe('mail_no_sender');
  });
});
