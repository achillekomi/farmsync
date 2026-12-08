// Soil analyses (optional): a plot and a date, the lab's results as on its bulletin and a
// photo of the bulletin. The manager adds them, the owner corrects, other farms see nothing.
import { describe, it, expect } from 'vitest';
import { admin, person, push, pullAll, mut, del, uuid, ofTable, farmTeam, catalogId } from './helpers.js';

const codes = (r) => r.body.rejected.map((x) => x.code);

describe('soil analyses', () => {
  it('need a date and a plot; pH 0-14, organic matter 0-100 %; a photo of the bulletin may follow', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const plot = await catalogId('plots', farm_id, 'Champ 1');
    const id = uuid();
    const soil = (f) => mut('soil_tests', uuid(), { farm_id, date: '2026-11-20', plot_id: plot, ...f });
    const r = await push(manager, [
      mut('soil_tests', id, { farm_id, date: '2026-11-20', plot_id: plot, lab: 'ITRA Lomé', ph: 5.8, organic_matter: 0.021, nitrogen: '0,09 %', phosphorus: '12 ppm', potassium: 'faible' }),
      mut('attachments', uuid(), { farm_id, parent_table: 'soil_tests', parent_id: id, name: 'bulletin.jpg', mime: 'image/jpeg', size: 1000 }),
      soil({}), // only the photo or nothing: allowed
      soil({ plot_id: null }),
      soil({ date: null }),
      soil({ ph: 15 }),
      soil({ organic_matter: 2 }),
      soil({ plot_id: uuid() }),
      soil({ date: '2099-01-01' }),
      soil({ nitrogen: 'x'.repeat(41) }),
    ]);
    expect(codes(r)).toEqual(['invalid', 'invalid', 'invalid', 'invalid', 'no_ref', 'future_date', 'invalid']);
    expect(r.body.applied.length).toBe(3);

    // The manager can't change it afterwards; the owner can, and deletes with a reason.
    expect(codes(await push(manager, [mut('soil_tests', id, { ph: 6 })]))).toEqual(['forbidden']);
    const owner = await person(a, { farm_id, role: 'owner' });
    expect((await push(owner, [mut('soil_tests', id, { ph: 6 })])).body.rejected).toEqual([]);
    const seen = ofTable((await pullAll(manager)).rows, 'soil_tests').find((x) => x.id === id);
    expect(seen).toMatchObject({ ph: 6, lab: 'ITRA Lomé', potassium: 'faible' });

    // A viewer reads but never writes; another farm's people see nothing.
    const viewer = await person(a, { farm_id, role: 'viewer' });
    expect(ofTable((await pullAll(viewer)).rows, 'soil_tests').length).toBe(2);
    expect(codes(await push(viewer, [soil({})]))).toEqual(['forbidden']);
    const other = await farmTeam(a);
    expect(ofTable((await pullAll(other.manager)).rows, 'soil_tests')).toEqual([]);
    expect(codes(await push(other.manager, [soil({})]))).toEqual(['forbidden']);

    expect((await push(owner, [del('soil_tests', id)])).body.rejected).toEqual([]);
    const after = (await pullAll(owner)).rows;
    expect(ofTable(after, 'soil_tests').map((x) => x.id)).not.toContain(id);
    expect(ofTable(after, 'attachments').filter((x) => x.parent_id === id)).toEqual([]);
  });
});
