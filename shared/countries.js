// The countries FarmSync knows, one profile each. Adding a country = adding a profile
// here (and its name in the translations, `enum.<time zone>`); everything else follows:
// - phone: country code, local number shape and an example (shared/validate.js
//   normalizePhone, the WhatsApp link of a receipt, the hints under phone fields);
// - timezone: the farm's business dates (farms.timezone, public/js/format.js), and the
//   key that tells a farm's country;
// - currency: code and symbol shown after amounts on the phone (formatMoney). Amounts
//   are whole numbers: fine for F CFA, cedi or naira amounts, not for cents;
// - for a new farm only (src/sync.js, at its creation; then editable in its Settings):
//   sowing months, languages, mobile money accounts in place of the template's, crops
//   added to the template's.
// The template farm ("Modèle") is Togolese, so Togo changes nothing.
//
// Crops: [name, days to first harvest, harvest unit (template unit key), irrigated, crop type].

export const COUNTRIES = {
  TG: {
    timezone: 'Africa/Lome',
    phone: { code: '228', local: /^\d{8}$/, example: '90 12 34 56' },
    currency: { code: 'XOF', symbol: 'F' },
  },
  CM: {
    timezone: 'Africa/Douala',
    // Mobile 6xx xx xx xx, fixed 2xx xx xx xx.
    phone: { code: '237', local: /^[26]\d{8}$/, example: '6 77 12 34 56' },
    currency: { code: 'XAF', symbol: 'F' }, // at par with the XOF
    // Bimodal forest zone (East, Centre, South): rains from mid-March to June and from
    // August to November.
    settings: { sowing1_from: 3, sowing1_to: 4, sowing2_from: 8, sowing2_to: 9, languages: 'fr,en' },
    // Template account id -> name in this country.
    accounts: { 'tpl-acc-flooz': 'MTN Mobile Money', 'tpl-acc-tmoney': 'Orange Money' },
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
  },
};

export const DEFAULT_COUNTRY = 'TG';
export const TIMEZONES = Object.values(COUNTRIES).map((c) => c.timezone);

// A farm's country, from its time zone; Togo when unknown.
export const countryOf = (farm) => Object.keys(COUNTRIES).find((k) => COUNTRIES[k].timezone === farm?.timezone) || DEFAULT_COUNTRY;
export const profileOf = (farm) => COUNTRIES[countryOf(farm)];

// A phone number typed without "+": its E.164 form when it is a local number or a
// country code + local number of a known country; null otherwise.
export function phoneWithCountry(digits) {
  for (const { phone } of Object.values(COUNTRIES)) {
    if (phone.local.test(digits)) return `+${phone.code}${digits}`;
    if (digits.startsWith(phone.code) && phone.local.test(digits.slice(phone.code.length))) return `+${digits}`;
  }
  return null;
}

// Every E.164 number that digits typed without "+" can be, one per known country whose
// local numbers (or country code + local number) look like them. Two countries whose
// local numbers look alike give two: the sign-in finds the account among them.
export function phoneCandidates(digits) {
  const out = new Set();
  for (const { phone } of Object.values(COUNTRIES)) {
    if (phone.local.test(digits)) out.add(`+${phone.code}${digits}`);
    if (digits.startsWith(phone.code) && phone.local.test(digits.slice(phone.code.length))) out.add(`+${digits}`);
  }
  return [...out];
}

// Farm settings of a new farm of that country (they replace the template's).
export const countrySettings = (country) => COUNTRIES[country]?.settings || {};

// The template's catalog rows of `table` as a new farm of `country` gets them. `units`:
// the template's units, to point the added crops at them. Added rows carry ids starting
// with "cc-", which the caller replaces like the template's.
export function countryRows(country, table, rows, units = []) {
  const p = COUNTRIES[country];
  if (!p) return rows;
  if (table === 'money_accounts' && p.accounts) return rows.map((r) => (p.accounts[r.id] ? { ...r, name: p.accounts[r.id] } : r));
  if (table === 'crops' && p.crops) {
    const have = new Set(rows.map((r) => String(r.name).toLowerCase()));
    const unitIds = new Set(units.map((u) => u.id));
    const extra = p.crops
      .filter(([name]) => !have.has(name.toLowerCase()))
      .map(([name, days, unit, irrigated, type], i) => ({
        id: `cc-crop-${i + 1}`,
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
