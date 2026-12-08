// What changes for a new farm outside Togo. The template farm ("Modèle") is Togolese:
// Flooz and T-Money accounts, sowing months of Badja (Maritime), Ewe and Kabiyè. A farm
// created with a Cameroon time zone (Africa/Douala) gets instead, at its creation only
// (src/sync.js; the phone's new-farm form only sends the time zone):
// - MTN Mobile Money and Orange Money in place of Flooz and T-Money;
// - the sowing months of the bimodal forest zone (East, Centre, South: rains from mid-March
//   to June and from August to November), sowing in March-April and August-September;
// - French and English only;
// - the crops of southern Cameroon added to the template's (macabo, plantain, cacao...).
// Everything stays editable in the farm's Settings afterwards.

export const COUNTRY_OF_TZ = { 'Africa/Lome': 'TG', 'Africa/Douala': 'CM' };

const CAMEROON = {
  settings: { sowing1_from: 3, sowing1_to: 4, sowing2_from: 8, sowing2_to: 9, languages: 'fr,en' },
  // Template account id -> name in Cameroon.
  accounts: { 'tpl-acc-flooz': 'MTN Mobile Money', 'tpl-acc-tmoney': 'Orange Money' },
  // name, days to first harvest, harvest unit (template key), irrigated, crop type.
  crops: [
    ['Macabo', 300, 'heap', 0, 'tuber'],
    ['Plantain', 365, 'bunch', 0, 'tree_crop'],
    ['Banane douce', 365, 'bunch', 0, 'tree_crop'],
    ['Haricot', 80, 'basin', 0, 'legume'],
    ['Pistache (egusi)', 120, 'basin', 0, 'legume'],
    ['Patate douce', 120, 'basin', 0, 'tuber'],
    ['Ndolè', 60, 'bundle', 0, 'vegetable'],
    ['Cacao', 1095, 'bag50', 0, 'tree_crop'],
    ['Café robusta', 1095, 'bag50', 0, 'tree_crop'],
    ['Palmier à huile', 1095, 'heap', 0, 'tree_crop'],
    ['Ananas', 540, 'heap', 0, 'tree_crop'],
  ],
};

export const countryOf = (farm) => COUNTRY_OF_TZ[farm?.timezone] || 'TG';

// Farm settings for a new farm of that country (they replace the template's).
export const countrySettings = (country) => (country === 'CM' ? CAMEROON.settings : {});

// The template's catalog rows as the new farm gets them: `rows` of table `table`, the
// template's units (to point the added crops at them). New rows carry ids starting with
// "cm-", rewired like the others by the caller.
export function countryRows(country, table, rows, units = []) {
  if (country !== 'CM') return rows;
  if (table === 'money_accounts') return rows.map((r) => (CAMEROON.accounts[r.id] ? { ...r, name: CAMEROON.accounts[r.id] } : r));
  if (table === 'crops') {
    const have = new Set(rows.map((r) => String(r.name).toLowerCase()));
    const unitIds = new Set(units.map((u) => u.id));
    const extra = CAMEROON.crops
      .filter(([name]) => !have.has(name.toLowerCase()))
      .map(([name, days, unit, irrigated, type], i) => ({
        id: `cm-crop-${i + 1}`,
        name,
        days_to_first_harvest: days,
        harvest_unit_id: unitIds.has(`tpl-unit-${unit}`) ? `tpl-unit-${unit}` : null,
        irrigated,
        crop_type: type,
      }));
    return [...rows, ...extra];
  }
  return rows;
}
