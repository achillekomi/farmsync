// The table registry: one definition of every synced table, imported by the Worker
// (validation, permissions, pull filtering) and by the phone (IndexedDB stores,
// indexes, local checks). Adding a business entity = a migration + an entry here + UI.
//
// Entry fields
//   scope        column holding the farm id ('id' for the farms table itself)
//   cols         columns the phone may write, each with its rule (see validate.js)
//   required     columns needed when the row is created
//   defaults     values the server fills on create when the phone sent nothing
//   parent       { table, col } — the row hangs off a parent row of the same farm.
//                { tables, tableCol, col } — polymorphic parent (attachments).
//                cascade: true — deleting the parent deletes this row too.
//                optional: true — only rows with the column set have a parent.
//   permissions  per role: { read, create, update, delete }, each true, false or 'own'
//                ('own' = only rows this person created). Short form: 'crud', 'cr', 'r'…
//   visibleTo    roles that receive the table at all (default: every role)
//   hiddenColumns per role, columns stripped from what that role receives and can't write
//   money        F CFA columns (non-negative integers unless their rule says otherwise)
//   immutableAfterCreate  columns that can't change once the row exists
//   serverManaged  phones never write this table (managed through online endpoints)
//   serverCols   server-set columns that phones receive but never write
//   indexes      IndexedDB indexes the UI needs
//   files        the table stores file metadata whose bytes live in R2
//   catalog      reference data copied from the template farm when a farm is created
//   writableBy   per column, the only roles that may write it (e.g. the owner's answer)
//   fillLater    per role, the only columns that role may change on a saved row, and
//                only while they are still empty (the manager records a hatch, once)
//   check        (row) => problem or null: a rule across the columns of one row
//   createRefCheck (row, ref) => problem or null: a rule on a new row and the rows its
//                reference columns point to (ref(col) gives the row, or undefined)
//   roleCheck    (row, role) => problem or null: a rule that depends on who writes
//   createCheck  (row) => problem or null: a rule for new rows only (old rows stay correctable)
//   siblings     { col, check(row, others) }: a rule across the rows sharing `col`
//                Both return null or { code, message, ...details }: the code is
//                translated on the phone, the English message is the server's reason.
//                (e.g. the feeding stages of one species must not overlap)
//   keepDeleteReason false: deleting needs no reason (everything else asks for one,
//                kept in change_log with the old values)
//   onOwnerAccount { col, mask? }: a row whose `col` is one of the owner's accounts
//                (OWNER_ACCOUNT_KINDS) is never sent to a manager or a viewer; with
//                `mask`, the row is sent but those columns are emptied (see ownerPart)
//
// Reference columns are R.id({ ref: 'table' }): the server checks the row exists on
// the same farm, and the template copy rewires them to the new farm's rows.
//
// Roles: 'admin' is platform-wide (every farm). 'owner', 'manager' and 'viewer' are
// held per farm in farm_members, so a person can be owner of one farm and manager
// of another; every check uses the role on the row's farm.

import { R } from './validate.js';
import { TIMEZONES } from './countries.js';

export const ROLES = ['admin', 'owner', 'manager', 'viewer'];
export const FARM_ROLES = ['owner', 'manager', 'viewer'];
// Where the farm's earnings are kept: the bank and the tontine are the owner's accounts.
// Managers and viewers never receive them, nor the money that goes in or out of them,
// so they can't see what the farm makes; they keep the daily cash (cash, mobile money).
export const OWNER_ACCOUNT_KINDS = ['bank', 'savings_group'];
export const seesOwnerAccounts = (role) => role === 'admin' || role === 'owner';
export const LANGS = ['fr', 'ee', 'kbp', 'en'];
export const OPS = ['read', 'create', 'update', 'delete'];

// The "Modèle" farm holds the default catalogs. Only admins see it; creating a farm
// copies its catalogs and settings. Nobody can be given access to it.
// The farm columns of "what the app brings" (shared/roi.js).
// The generator's fuel per hour and the alert ratio: the owner's control, never sent to
// the manager (who would otherwise declare exactly what is expected).
export const FUEL_CONTROL_COLS = ['generator_l_per_hour', 'fuel_gap_alert_ratio'];
export const ROI_COLS = ['roi_start_date', 'roi_tool_cost_year', 'roi_base_egg_loss_trays', 'roi_base_feed_loss_bags', 'roi_base_mortality', 'roi_base_laying', 'roi_hen_value'];
export const TEMPLATE_FARM_ID = 'farm-template';

// Enumerations shared by the server, the forms and the translations (enum.<name>.<value>).
export const ENUMS = {
  pump_type: ['generator', 'solar_pump', 'mains', 'manual'],
  account_kind: ['cash', 'mobile_money', 'bank', 'savings_group', 'owner_paid', 'supplier_debt'],
  direction: ['in', 'out', 'both'],
  item_type: ['harvest', 'animal_product', 'animal', 'feed', 'feed_ingredient', 'seed', 'input', 'vet_product', 'fuel', 'other'],
  // The ingredients of a feed formula; an item can say it is one of them (for stock).
  ingredient: ['maize', 'bran', 'soy_cake', 'cotton_peanut_cake', 'palm_kernel_cake', 'fish_meal', 'shell_limestone', 'dicalcium_phosphate', 'salt', 'premix'],
  species_group: ['poultry', 'small_ruminants', 'pigs', 'rabbits', 'other'],
  tracking: ['batch', 'individual', 'both'],
  // A plot is a field, beds, or a housing (logement) where animals live (HOUSING_KINDS).
  plot_kind: ['field', 'garden_beds', 'building', 'pen', 'henhouse', 'pigsty', 'sheepfold', 'rabbitry', 'cage', 'store'],
  made_or_bought: ['made', 'bought'],
  worker_role: ['manager', 'worker', 'guard'],
  pay_type: ['daily', 'monthly'],
  correction_status: ['open', 'corrected', 'refused'],
  batch_status: ['active', 'sold_out', 'closed'],
  sex: ['female', 'male'],
  origin: ['born_here', 'bought', 'gift'],
  animal_status: ['present', 'sold', 'dead', 'culled', 'consumed_or_given'],
  // Sales lower the headcount from the sales table (money), so they are not events here;
  // the owner's control weighings have their own table.
  event_type: ['birth', 'death', 'illness', 'vaccine', 'deworming', 'care', 'weighing', 'purchase', 'culling', 'consumed_or_given', 'headcount'],
  check_result: ['ok', 'refused'],
  // Stock ledger: levels are always computed from these rows (shared/stock.js).
  stock_type: ['entry', 'exit', 'opening_inventory', 'loss', 'count', 'consumed_or_given', 'transfer'],
  loss_cause: ['weevils', 'mould', 'rats', 'rot', 'theft', 'other_cause'],
  bag_state: ['full', 'opened', 'empty_returned', 'missing'],
  // The two photos of a feed exit: the bag on the scale, then the feeders. A weighing's
  // photos are 'scale' too (one per animal weighed): the server reads the weight on them.
  // 'group': the day labourers at work (a task's day, or the daily roll call): the server
  // counts the people on it. 'face': a worker's own photo.
  photo_kind: ['scale', 'feeders', 'before', 'after', 'group', 'harvest', 'face'],
  // The owner's surprise phone call to a day labourer: did he work that day?
  call_result: ['confirmed', 'not_there', 'no_answer'],
  task_review: ['approved', 'refused'],
  cash_direction: ['in', 'out'],
  investment_type: ['building', 'tools', 'water_energy', 'breeding_animals', 'plantation', 'vehicle', 'other'],
  crop_status: ['in_progress', 'harvested', 'abandoned'],
  crop_type: ['cereal', 'legume', 'vegetable', 'tuber', 'tree_crop', 'other'],
  rain_strength: ['strong', 'medium', 'light'],
  fuel_operation: ['fuel_purchase', 'pumping', 'other_use', 'fuel_count'],
  generator_fuel: ['petrol', 'diesel'],
  brood_method: ['hen', 'incubator'],
  // Why a batch or an animal weighs much less than expected (the manager's explanation).
  growth_cause: ['illness', 'parasites', 'feed_short', 'feed_quality', 'water_short', 'heat', 'scale_error', 'other'],
  // Machines and equipment (shared/machines.js).
  machine_kind: ['generator', 'water_pump', 'solar_kit', 'grinder', 'motorbike', 'vehicle', 'sprayer', 'hand_tools', 'building', 'other'],
  // What happens to a machine. Its state comes from the last of breakdown, repaired,
  // lost, stolen, found, sold_off and scrapped; 'seen' is the Saturday check.
  machine_event: ['breakdown', 'repaired', 'service', 'run', 'seen', 'lost', 'stolen', 'found', 'sold_off', 'scrapped'],
};

// The plot kinds that house animals (batches and animals are placed in them).
export const HOUSING_KINDS = ['building', 'pen', 'henhouse', 'pigsty', 'sheepfold', 'rabbitry', 'cage'];
export const isHousing = (plot) => !plot?.kind || HOUSING_KINDS.includes(plot.kind);
// A field or beds, where crops grow (no kind: could be anything, so it is offered).
export const isCropPlot = (plot) => !plot?.kind || plot.kind === 'field' || plot.kind === 'garden_beds';

// Catalog columns that only mean something for some choices of another column: the
// settings form shows them only then (public/js/views/settings.js) and empties them
// when the choice no longer fits. '' = nothing chosen yet: shown.
// table -> col -> [column of the choice, choices for which it is shown]
const VET_ONLY = ['type', ['vet_product', '']];
const MADE_ONLY = ['made_or_bought', ['made', '']];
const GENERATOR_ONLY = ['pump_type', ['generator', '']];
const LAYERS_ONLY = ['module_layers', ['1']];
const LIVESTOCK_ONLY = ['module_livestock', ['1', '']];
export const SHOWN_WHEN = {
  // Farm settings (the template farm shows everything): the generator with a generator,
  // the laying hens' figures with that module, the animals' with livestock, the crop
  // advice with crops.
  farms: {
    generator_model: GENERATOR_ONLY,
    generator_fuel: GENERATOR_ONLY,
    generator_kva: GENERATOR_ONLY,
    generator_l_per_hour: GENERATOR_ONLY,
    hour_meter: GENERATOR_ONLY,
    fuel_gap_alert_ratio: GENERATOR_ONLY,
    fuel_alert_threshold_l: GENERATOR_ONLY,
    laying_alert_threshold: LAYERS_ONLY,
    egg_weight_kg: LAYERS_ONLY,
    roi_base_egg_loss_trays: LAYERS_ONLY,
    roi_base_laying: LAYERS_ONLY,
    roi_hen_value: LAYERS_ONLY,
    livestock_water_share: LIVESTOCK_ONLY,
    roi_base_feed_loss_bags: LIVESTOCK_ONLY,
    roi_base_mortality: LIVESTOCK_ONLY,
    ...Object.fromEntries(['sowing1_from', 'sowing1_to', 'sowing2_from', 'sowing2_to', 'sowing_rain_mm', 'dry_spell_days'].map((c) => [c, ['module_crops', ['1', '']]])),
  },
  feed_formulas: {
    ...Object.fromEntries(ENUMS.ingredient.map((i) => [`pct_${i}`, MADE_ONLY])),
    bag_price: ['made_or_bought', ['bought', '']],
  },
  plots: {
    capacity_heads: ['kind', [...HOUSING_KINDS, '']],
    area_m2: ['kind', ['field', 'garden_beds', '']],
  },
  items: {
    ingredient: ['type', ['feed_ingredient', '']],
    dose_per_head: VET_ONLY,
    doses_per_vial: VET_ONLY,
    use_within_hours: VET_ONLY,
    withdrawal_days: VET_ONLY,
    egg_withdrawal_days: VET_ONLY,
    keeps_days: ['type', ['harvest', 'animal_product', '']],
  },
  species: {
    collar_letter: ['tracking', ['individual', 'both', '']],
  },
};
// The columns of `table` that don't apply to `row` (a row or the form's values).
export const notShown = (table, row) =>
  Object.entries(SHOWN_WHEN[table] || {})
    .filter(([, [by, values]]) => !values.includes(String(row?.[by] ?? '')))
    .map(([col]) => col);

// Years an investment is spread over when the owner gives none.
export const USEFUL_LIFE = { building: 10, tools: 5, water_energy: 5, breeding_animals: 4, plantation: 10, vehicle: 5, other: 3 };

// Events that need a number of heads, and those that must say which animal or batch.
export const COUNT_EVENTS = ['birth', 'death', 'purchase', 'culling', 'consumed_or_given', 'headcount'];

// Formula percentage columns, in the order of the ingredient list.
export const FORMULA_COLS = ENUMS.ingredient.map((i) => `pct_${i}`);

// Reference data: read by everyone on the farm, changed by the owner and the admin.
const CATALOG_PERMISSIONS = { admin: 'crud', owner: 'crud', manager: 'r', viewer: 'r' };
const catalog = (cols, extra = {}) => ({
  scope: 'farm_id',
  catalog: true,
  cols: { farm_id: R.id(), ...cols },
  immutableAfterCreate: ['farm_id'],
  permissions: CATALOG_PERMISSIONS,
  indexes: ['farm_id'],
  ...extra,
  required: ['farm_id', ...(extra.required || ['name'])],
});
const name = (max = 80) => R.text(max, { min: 1 });
const ref = (table) => R.id({ ref: table });

// Records the manager's report of a mistake can point to. Grows with each business table.
// Records that can be paid by the owner himself (what the farm owes him, shared/money.js).
export const ADVANCE_TABLES = ['owner_expenses', 'cash_entries', 'investments', 'fuel_log', 'payments', 'batches', 'animals', 'livestock_events', 'vet_visits', 'stock_movements', 'machine_events'];
export const CORRECTABLE = ['batches', 'animals', 'livestock_events', 'matings', 'egg_collections', 'broods', 'batch_moves', 'animal_moves', 'stock_movements', 'town_trips', 'feed_batches_made', 'sales', 'repayments', 'cash_entries', 'vet_visits', 'crop_cycles', 'harvests', 'rainfall', 'soil_tests', 'fuel_log', 'attendance', 'payments', 'work_tasks', 'machine_events'];
// What the server reads on a photo of the scale (src/scale.js): owner's control only.
// What the server reads on a photo (src/scale.js, src/people.js): the weight on the scale,
// the number of people on a group photo. The owner's control: managers never get it.
export const SCALE_READ_COLS = ['read_kg', 'read_status', 'read_at', 'read_tries', 'read_people'];

// Records photos can be added to (a receipt, a bag on the scale…).
export const WITH_PHOTOS = ['batches', 'animals', 'livestock_events', 'vet_visits', 'egg_collections', 'correction_requests', 'stock_movements', 'sales', 'repayments', 'cash_entries', 'owner_expenses', 'investments', 'harvests', 'soil_tests', 'fuel_log', 'payments', 'work_tasks', 'machines', 'machine_events', 'roll_calls', 'workers'];

// Business records: the manager adds them and never changes them afterwards (he
// reports an error instead); the owner and the admin correct and delete, with history.
// A time of day, HH:MM (24 h).
const TIME_PATTERN = '^([01]\\d|2[0-3]):[0-5]\\d$';
const RECORD_PERMISSIONS = { admin: 'crud', owner: 'crud', manager: 'cr', viewer: 'r' };
// The owner's control data: never sent to managers or viewers.
const OWNER_ONLY = { permissions: { admin: 'crud', owner: 'crud' }, visibleTo: ['admin', 'owner'] };
const record = (cols, extra = {}) => ({
  scope: 'farm_id',
  cols: { farm_id: R.id(), ...cols },
  immutableAfterCreate: ['farm_id'],
  permissions: RECORD_PERMISSIONS,
  indexes: ['farm_id'],
  ...extra,
  required: ['farm_id', ...(extra.required || [])],
});
// A store column points to a plot of kind 'store' (magasin, grenier).
// Machines: what the manager never receives, the events that need a reason, those only
// the owner records, and those that can be paid.
const MACHINE_OWNER_COLS = ['investment_id', 'opening_value', 'l_per_hour'];
export const WHY_EVENTS = ['breakdown', 'lost', 'stolen', 'sold_off', 'scrapped'];
export const OWNER_EVENTS = ['sold_off', 'scrapped'];
export const PAID_EVENTS = ['repaired', 'service', 'run'];
const storeProblem = (plot) => (plot && plot.kind !== 'store' ? { code: 'not_a_store', message: 'Choose a store (magasin, grenier)' } : null);
// A record is about one batch or one animal, never both.
const oneTarget = (r) =>
  !r.batch_id === !r.animal_id ? { code: 'one_target', message: 'Choose either a batch or an animal' } : null;
// Dates of things that happened: not after tomorrow (time zones, phone clocks).
// A care's withdrawal dates shorter than its product's periods.
const plusDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export function withdrawalProblem(r, product) {
  if (!product || !r.date) return null;
  const short = (days, until) => days > 0 && (!until || until < plusDays(r.date, days));
  if (short(product.withdrawal_days, r.withdrawal_until)) return { code: 'withdrawal_short', until: plusDays(r.date, product.withdrawal_days), message: 'The withdrawal period of this product is longer' };
  if (short(product.egg_withdrawal_days, r.egg_withdrawal_until)) return { code: 'egg_withdrawal_short', until: plusDays(r.date, product.egg_withdrawal_days), message: 'The egg withdrawal period of this product is longer' };
  return null;
}
const notFuture = (date) => {
  if (!date) return null;
  const limit = new Date(Date.now() + 36 * 3600 * 1000).toISOString().slice(0, 10);
  return date > limit ? { code: 'future_date', message: 'This date is in the future' } : null;
};
// A bought animal's price goes with its date; only a bought animal has them.
const purchaseProblem = (r) => {
  const any = r.purchase_cost || r.purchase_date || r.account_id;
  if (any && r.origin !== 'bought') return { code: 'not_bought', message: 'Only a bought animal has a purchase date, price and account' };
  if (r.purchase_cost && !r.purchase_date) return { code: 'purchase_date_required', message: 'Give the day it was bought' };
  if (r.purchase_date && r.birth_date && r.purchase_date < r.birth_date) return { code: 'bought_before_birth', message: 'It was bought before it was born' };
  return null;
};
// Money paid for something (a care, a visit) leaves an account: required on a new row
// (rows saved before 05/12/2026 had no account and stay as they are).
const paidFrom = (amount, r) => (amount > 0 && !r.account_id && !r.created_at ? { code: 'account_required', message: 'Say where the money went' } : null);
// A money row belongs to one activity: a species, a crop, or neither (General).
const oneActivity = (r) => (r.species_id && r.crop_id ? { code: 'one_activity', message: 'Choose a species or a crop, not both' } : null);
const unique = (col, code) => ({
  col: 'farm_id',
  check: (r, others) => {
    const v = String(r[col] ?? '').trim().toLowerCase();
    const o = v && others.find((x) => String(x[col] ?? '').trim().toLowerCase() === v);
    return o ? { code, value: o[col], message: `${o[col]} is already used on this farm` } : null;
  },
});

export const TABLES = {
  farms: {
    scope: 'id',
    cols: {
      name: R.text(120, { min: 1 }),
      location: R.text(120), // the locality, e.g. "Badja"
      // The farm's position (decimal degrees) for the weather forecast (shared/weather.js).
      latitude: R.num(-90, 90, { decimals: 5 }),
      longitude: R.num(-180, 180, { decimals: 5 }),
      // Advice for the crops (shared/crop-advice.js): the sowing months of the two rainy
      // seasons (1-12), the rain that makes the soil ready to sow, the days without rain
      // that make a dry spell. Set for Badja by migration 0020; another country sets its own.
      sowing1_from: R.int(1, 12),
      sowing1_to: R.int(1, 12),
      sowing2_from: R.int(1, 12),
      sowing2_to: R.int(1, 12),
      sowing_rain_mm: R.num(1, 500),
      dry_spell_days: R.int(3, 60),
      default_language: R.enum(LANGS),
      // The languages offered on this farm ("fr,ee,en"); empty = all of them. A person
      // chooses among those of their farms (the owner's choice, 06/12/2026).
      languages: R.list(LANGS),
      // The farm's country (shared/countries.js): business dates, phone numbers, currency.
      timezone: R.enum(TIMEZONES),
      area_ha: R.num(0, 100000),
      owner_name: R.text(80),
      manager_name: R.text(80),
      water_source: R.text(80),
      pump_type: R.enum(ENUMS.pump_type),
      tank_count: R.int(0, 1000),
      tank_capacity_l: R.int(0, 1000000),
      livestock_water_share: R.num(0, 1, { percent: true }),
      cash_alert_threshold: R.money(),
      fuel_alert_threshold_l: R.num(0, 100000),
      // The generator and the pump, for the fuel control (shared/fieldwork.js fuelControl).
      generator_model: R.text(80),
      generator_fuel: R.enum(ENUMS.generator_fuel),
      generator_kva: R.num(0, 1000),
      pump_power_kw: R.num(0, 1000),
      generator_l_per_hour: R.num(0, 100),
      pump_flow_m3_per_hour: R.num(0, 1000),
      hour_meter: R.bool(),
      fuel_gap_alert_ratio: R.num(0, 10, { percent: true }),
      usage_alert_ratio: R.num(0, 10, { percent: true }),
      laying_alert_threshold: R.num(0, 1, { percent: true }),
      egg_weight_kg: R.num(0, 1),
      report_recipients: R.emails(10),
      report_from: R.emails(1),
      // The farm's accountant: the month's accounts are sent there on the 1st.
      accountant_emails: R.emails(5),
      module_layers: R.bool(),
      module_crops: R.bool(),
      // Off for a farm without animals (crops only): the Livestock tab is hidden.
      module_livestock: R.bool(),
      // What the app brings (shared/roi.js): the "before" figures the owner declares.
      roi_start_date: R.date(),
      roi_tool_cost_year: R.money(),
      roi_base_egg_loss_trays: R.num(0, 100000),
      roi_base_feed_loss_bags: R.num(0, 10000),
      roi_base_mortality: R.num(0, 1, { percent: true }),
      roi_base_laying: R.num(0, 1, { percent: true }),
      roi_hen_value: R.money(),
    },
    required: ['name'],
    defaults: { default_language: 'fr', timezone: 'Africa/Lome', module_layers: 0, module_crops: 1, module_livestock: 1 },
    money: ['cash_alert_threshold', 'roi_tool_cost_year', 'roi_hen_value'],
    serverCols: ['is_template'],
    permissions: { admin: 'crud', owner: 'ru', manager: 'r', viewer: 'r' },
    // What the app brings is the owner's alone (his choice, 04/12/2026).
    hiddenColumns: { manager: ['report_recipients', 'report_from', 'accountant_emails', ...ROI_COLS, ...FUEL_CONTROL_COLS], viewer: ['report_recipients', 'report_from', 'accountant_emails', ...ROI_COLS, ...FUEL_CONTROL_COLS] },
    // The sender address is set by the admin only: an owner could otherwise send as
    // any address of an onboarded domain (another farm's included). Owners see it.
    writableBy: { report_from: ['admin'] },
  },

  // Who works on which farm, with which role. Phones receive it to show names and
  // roles; it changes only through the online people-management endpoints.
  farm_members: {
    scope: 'farm_id',
    serverManaged: true,
    cols: { user_id: R.id(), farm_id: R.id(), role: R.enum(FARM_ROLES) },
    permissions: { admin: 'r', owner: 'r', manager: 'r', viewer: 'r' },
    indexes: ['farm_id', 'user_id'],
  },

  // ---------- settings and catalogs (copied from the template farm) ----------

  // "Paid by owner" and "Feed mill debt" accounts count in costs and margins but not
  // in the manager's cash position.
  money_accounts: catalog(
    { name: name(60), kind: R.enum(ENUMS.account_kind), opening_balance: R.money() },
    { required: ['name', 'kind'], defaults: { kind: 'cash', opening_balance: 0 }, money: ['opening_balance'] }
  ),
  categories: catalog({ name: name(), direction: R.enum(ENUMS.direction) }, { required: ['name', 'direction'], defaults: { direction: 'both' } }),
  units: catalog({ name: name(40), kg_equivalent: R.num(0, 100000) }),
  items: catalog(
    {
      name: name(),
      type: R.enum(ENUMS.item_type),
      usual_unit_id: ref('units'),
      reference_price: R.money(),
      stock_alert_threshold: R.num(0, 1000000),
      ingredient: R.enum(ENUMS.ingredient),
      // Health products: the dose for one animal (in the usual unit), the vial size and
      // how many hours an opened vial keeps (shared/vet.js).
      dose_per_head: R.num(0, 1000),
      doses_per_vial: R.int(1, 100000),
      use_within_hours: R.int(1, 720),
      // Withdrawal periods (délais d'attente): days after a care with this product during
      // which the meat (or milk) and the eggs must not be sold. The care's "do not sell
      // before" dates follow from them (shared/livestock.js withdrawalDates).
      withdrawal_days: R.int(0, 365),
      egg_withdrawal_days: R.int(0, 365),
      // Harvests: days a product keeps once in store (plantain 7, maize grain 180…).
      keeps_days: R.int(1, 3650),
    },
    { required: ['name', 'type'], money: ['reference_price'] }
  ),
  // The owner's reference price of a product in one unit (a bag, a bunch, a kg…): a sale
  // well under it needs the manager's reason (shared/prices.js). One price per unit.
  item_prices: catalog(
    { item_id: ref('items'), unit_id: ref('units'), price: R.money({ min: 1 }) },
    {
      required: ['item_id', 'unit_id', 'price'],
      money: ['price'],
      indexes: ['farm_id', 'item_id'],
      siblings: {
        col: 'farm_id',
        check: (r, others) => (others.some((o) => o.item_id === r.item_id && o.unit_id === r.unit_id) ? { code: 'price_unit_taken', message: 'This product already has a price in this unit' } : null),
      },
    }
  ),
  species: catalog(
    {
      name: name(60),
      group_name: R.enum(ENUMS.species_group),
      tracking: R.enum(ENUMS.tracking),
      gestation_days: R.int(0, 400),
      target_sale_age_days: R.int(0, 5000),
      target_sale_weight_kg: R.num(0, 1000),
      sale_price_per_kg: R.money(),
      breeding_age_days: R.int(0, 5000),
      collar_letter: R.text(2, { pattern: '^[A-Z]{0,2}$' }),
      water_l_per_head: R.num(0, 500),
    },
    { required: ['name', 'group_name', 'tracking'], defaults: { tracking: 'batch' }, money: ['sale_price_per_kg'] }
  ),
  crops: catalog(
    // crop_type drives the weather advice (shared/crop-advice.js); empty: guessed from the name.
    { name: name(60), days_to_first_harvest: R.int(0, 2000), harvest_unit_id: ref('units'), irrigated: R.bool(), crop_type: R.enum(ENUMS.crop_type), yield_kg_per_ha: R.num(0, 1000000) },
    { defaults: { irrigated: 0 } }
  ),
  // Sites: zones inside a farm (« Zone volailles », « Site nord »…). Each plot and each
  // housing belongs to one, so the figures can be read site by site (shared/sites.js).
  // labour_share: the part of the staff's cost the owner puts on this site; when no
  // site has one, the staff's cost is shared by the animals' needs (shared/sites.js).
  sites: catalog({ name: name(), note: R.text(300), labour_share: R.num(0, 1, { percent: true }) }),
  // Fields, beds and housings (logements). A housing's capacity in heads lets the app
  // warn when it is full.
  plots: catalog({ name: name(), kind: R.enum(ENUMS.plot_kind), site_id: ref('sites'), capacity_heads: R.int(1, 1000000), area_m2: R.num(0, 100000000) }),
  rations: catalog(
    {
      species_id: ref('species'),
      stage: R.text(60, { min: 1 }),
      day_from: R.int(0, 10000),
      day_to: R.int(0, 10000),
      grams_per_day: R.num(0, 20000),
      feed_id: ref('items'),
      weight_start_kg: R.num(0, 2000),
      weight_end_kg: R.num(0, 2000),
      source: R.text(300),
    },
    {
      required: ['species_id', 'stage', 'day_from', 'day_to'],
      indexes: ['farm_id', 'species_id'],
      check: (r) =>
        r.day_from != null && r.day_to != null && r.day_from > r.day_to ? { code: 'stage_days', message: 'The first day must come before the last day' } : null,
      siblings: {
        col: 'species_id',
        check: (r, others) => {
          const o = others.find((x) => x.day_from <= r.day_to && r.day_from <= x.day_to);
          return o
            ? { code: 'stage_overlap', stage: o.stage, from: o.day_from, to: o.day_to, message: `Days ${r.day_from} to ${r.day_to} overlap the stage “${o.stage}” (${o.day_from} to ${o.day_to})` }
            : null;
        },
      },
    }
  ),
  feed_formulas: catalog(
    {
      feed_id: ref('items'),
      for_whom: R.text(200),
      made_or_bought: R.enum(ENUMS.made_or_bought),
      ...Object.fromEntries(FORMULA_COLS.map((c) => [c, R.num(0, 100)])),
      bag_price: R.money(),
      instructions: R.text(1000),
    },
    {
      required: ['feed_id', 'made_or_bought'],
      defaults: { made_or_bought: 'made' },
      money: ['bag_price'],
      check: (r) => {
        if (r.made_or_bought !== 'made') return null;
        const total = Math.round(formulaTotal(r) * 100) / 100;
        return Math.abs(total - 100) > 0.05 ? { code: 'formula_total', total, message: `The ingredients make ${total} %, not 100 %` } : null;
      },
    }
  ),
  health_plan: catalog(
    {
      species_id: ref('species'),
      intervention: R.text(100, { min: 1 }),
      product_id: ref('items'),
      age_days: R.int(0, 10000),
      repeat_every_days: R.int(1, 3650),
      dose_per_head: R.num(0, 1000), // wins over the product's
      note: R.text(300),
    },
    { required: ['species_id', 'intervention', 'age_days'], indexes: ['farm_id', 'species_id'] }
  ),
  // `alert`: a death or illness with this cause raises an alert (theft, predator).
  diseases: catalog({ name: name(), alert: R.bool() }, { defaults: { alert: 0 } }),
  collar_colours: catalog({ name: name(30) }),
  // Field workers and the guard: not app users; the manager records their days.
  workers: catalog(
    {
      name: name(),
      role: R.enum(ENUMS.worker_role),
      pay_type: R.enum(ENUMS.pay_type),
      daily_rate: R.money(),
      opening_amount_due: R.money(),
      phone: R.text(30),
    },
    {
      required: ['name', 'role', 'pay_type'],
      defaults: { role: 'worker', pay_type: 'daily', opening_amount_due: 0 },
      money: ['daily_rate', 'opening_amount_due'],
      // The manager adds a new day labourer on the spot (name, phone); what he is paid
      // and owed stays the owner's to set.
      permissions: { ...CATALOG_PERMISSIONS, manager: 'cr' },
      writableBy: { daily_rate: ['admin', 'owner'], opening_amount_due: ['admin', 'owner'] },
    }
  ),
  // The manager may add a customer (a new buyer at the market, offline), not change one.
  customers: catalog(
    { name: name(), phone: R.text(30), opening_credit: R.money() },
    { defaults: { opening_credit: 0 }, money: ['opening_credit'], permissions: { ...CATALOG_PERMISSIONS, manager: 'cr' } }
  ),
  suppliers: catalog({ name: name(), phone: R.text(30) }),

  // ---------- livestock ----------

  // A group of animals raised together (mostly poultry). The headcount is never stored:
  // it is the initial headcount plus births and purchases, minus deaths, culling,
  // consumed or given, and sales (shared/livestock.js).
  batches: record(
    {
      code: R.text(40, { min: 1 }),
      species_id: ref('species'),
      plot_id: ref('plots'),
      arrival_date: R.date(),
      age_at_arrival_days: R.int(0, 10000),
      initial_headcount: R.int(1, 1000000),
      purchase_cost: R.money(),
      // Who paid: the money leaves this account (the owner's, a debt, or the cash).
      account_id: ref('money_accounts'),
      status: R.enum(ENUMS.batch_status),
      note: R.text(500),
    },
    {
      required: ['code', 'species_id', 'arrival_date', 'initial_headcount', 'status'],
      defaults: { status: 'active', age_at_arrival_days: 0 },
      money: ['purchase_cost'],
      check: (r) => notFuture(r.arrival_date),
      siblings: unique('code', 'code_taken'),
    }
  ),

  // Animals followed one by one (pigs, goats, sheep, rabbits, breeders). Tag "P26-07":
  // species letter, birth year, number. Its status is what the owner set; a death,
  // culling or "consumed or given" event also takes it out of the herd.
  animals: record(
    {
      tag: R.text(16, { min: 1, pattern: '^[A-Z]{1,2}\\d{2}-\\d{2,4}$' }),
      species_id: ref('species'),
      sex: R.enum(ENUMS.sex),
      birth_date: R.date(),
      mother_id: ref('animals'),
      father_id: ref('animals'),
      // A father that never lived on the farm (a mother bought already pregnant, a
      // borrowed male): his name. Young with the same outside father are half-siblings.
      outside_father: R.text(60),
      origin: R.enum(ENUMS.origin),
      // A bought animal: when, how much, and the account that paid. The price counts in
      // the species' margin on that day and leaves that account (shared/money.js).
      purchase_date: R.date(),
      purchase_cost: R.money(),
      account_id: ref('money_accounts'),
      line_colour_id: ref('collar_colours'),
      // The housing it was placed in when recorded; it changes with animal_moves.
      plot_id: ref('plots'),
      // A detail inside the housing (box number, cage).
      pen: R.text(40),
      status: R.enum(ENUMS.animal_status),
      note: R.text(500),
    },
    {
      required: ['tag', 'species_id', 'sex', 'origin', 'status'],
      defaults: { status: 'present', origin: 'born_here' },
      money: ['purchase_cost'],
      indexes: ['farm_id', 'mother_id'],
      check: (r) =>
        (r.mother_id && r.mother_id === r.id) || (r.father_id && r.father_id === r.id) || (r.mother_id && r.mother_id === r.father_id)
          ? { code: 'own_parent', message: 'An animal can’t be its own parent' }
          : r.father_id && r.outside_father?.trim()
            ? { code: 'two_fathers', message: 'Choose a father on the farm or a father outside the farm, not both' }
            : purchaseProblem(r) || notFuture(r.birth_date) || notFuture(r.purchase_date),
      siblings: unique('tag', 'tag_taken'),
    }
  ),

  // Everything that happens to a batch or an animal, one row per event.
  livestock_events: record(
    {
      batch_id: ref('batches'),
      animal_id: ref('animals'),
      date: R.date(),
      type: R.enum(ENUMS.event_type),
      count: R.int(1, 1000000),
      average_weight_kg: R.num(0, 2000),
      health_plan_id: ref('health_plan'),
      product_id: ref('items'),
      cost: R.money(),
      account_id: ref('money_accounts'),
      disease_id: ref('diseases'),
      symptoms: R.text(500),
      withdrawal_until: R.date(),
      // The eggs of the batch are not sold before this day (they stay out of the stock).
      egg_withdrawal_until: R.date(),
      note: R.text(500),
      // A weighing far under the expected weight: the manager says why (shared/weights.js).
      growth_cause: R.enum(ENUMS.growth_cause),
      growth_note: R.text(500),
    },
    {
      required: ['date', 'type'],
      money: ['cost'],
      indexes: ['farm_id', 'batch_id', 'animal_id'],
      // The manager changes nothing he recorded, but explains a low weighing later, once.
      permissions: { admin: 'crud', owner: 'crud', manager: { read: true, create: true, update: true, delete: false }, viewer: 'r' },
      fillLater: { manager: ['growth_cause', 'growth_note'] },
      // Paid from the owner's bank or tontine: a manager sees the care, not its money.
      onOwnerAccount: { col: 'account_id', mask: ['cost', 'account_id'] },
      check: (r) => {
        const target = oneTarget(r);
        if (target) return target;
        const paid = paidFrom(r.cost, r);
        if (paid) return paid;
        if (COUNT_EVENTS.includes(r.type) && r.batch_id && !r.count) return { code: 'count_required', message: 'Say how many animals' };
        if (r.type === 'birth' && !r.count) return { code: 'count_required', message: 'Say how many young were born' };
        if (r.type === 'weighing' && !r.average_weight_kg) return { code: 'weight_required', message: 'Give the average weight' };
        if ((r.growth_cause || r.growth_note) && r.type !== 'weighing') return { code: 'cause_weighing_only', message: 'Only a weighing says why the animals grow slowly' };
        if (r.growth_cause === 'other' && !String(r.growth_note || '').trim()) return { code: 'growth_note_required', message: 'Say in a few words why they weigh less' };
        if (r.withdrawal_until && r.date && r.withdrawal_until < r.date) return { code: 'withdrawal_before', message: 'The end of the withdrawal period is before the event' };
        if (r.egg_withdrawal_until && r.date && r.egg_withdrawal_until < r.date) return { code: 'withdrawal_before', message: 'The end of the withdrawal period is before the event' };
        return notFuture(r.date);
      },
      // A care with a product that has a withdrawal period: its "do not sell before"
      // dates are at least the care's date plus those days (the phone fills them in).
      createRefCheck: (r, ref) => withdrawalProblem(r, ref('product_id')),
      // A new death says why (a disease, a predator, theft… or "Cause inconnue"), so the
      // owner sees what the farm loses and why (shared/livestock.js lossSummary). Deaths
      // saved before this rule keep no cause and can still be corrected.
      createCheck: (r) => (r.type === 'death' && !r.disease_id ? { code: 'cause_required', message: 'Choose the cause of death' } : null),
    }
  ),

  // The owner's Saturday weighings, compared with the manager's last weighing.
  control_weighings: record(
    { batch_id: ref('batches'), animal_id: ref('animals'), date: R.date(), sample_count: R.int(1, 100000), average_weight_kg: R.num(0.01, 2000), note: R.text(500) },
    { ...OWNER_ONLY, required: ['date', 'average_weight_kg'], indexes: ['farm_id', 'batch_id', 'animal_id'], check: (r) => oneTarget(r) || notFuture(r.date) }
  ),

  // A female and a male put together. The family check is done on the phone before
  // saving; a mating that really happened is kept even if the check fails (alert).
  matings: record(
    { date: R.date(), female_id: ref('animals'), male_id: ref('animals'), note: R.text(500) },
    { required: ['date', 'female_id', 'male_id'], indexes: ['farm_id', 'female_id'], check: (r) => notFuture(r.date) }
  ),

  // "Check a couple" before a mating (owner): what the check answered, and when.
  couple_checks: record(
    { date: R.date(), female_id: ref('animals'), male_id: ref('animals'), result: R.enum(ENUMS.check_result), problem: R.text(40) },
    { ...OWNER_ONLY, required: ['date', 'female_id', 'male_id', 'result'] }
  ),

  // Layers only (the module can be off for a farm).
  egg_collections: record(
    { batch_id: ref('batches'), date: R.date(), eggs_collected: R.int(0, 1000000), eggs_broken: R.int(0, 1000000), note: R.text(500) },
    {
      required: ['batch_id', 'date', 'eggs_collected'],
      defaults: { eggs_broken: 0 },
      indexes: ['farm_id', 'batch_id'],
      check: (r) => (r.eggs_broken > r.eggs_collected ? { code: 'broken_more', message: 'More broken eggs than eggs collected' } : notFuture(r.date)),
    }
  ),

  // Eggs set to hatch, under a hen or in an incubator, from a batch of the farm (or
  // bought: no batch). The expected hatch is the set date plus the species' incubation
  // (gestation_days). The hatch day records the chicks born and the batch they started.
  // The manager records the hatch later on the brood (fillLater), and changes nothing
  // else; the owner corrects and deletes. `from_egg_stock`: the eggs were taken from
  // the eggs product, whose stock they leave (shared/stock.js).
  broods: record(
    {
      batch_id: ref('batches'),
      species_id: ref('species'),
      method: R.enum(ENUMS.brood_method),
      set_date: R.date(),
      eggs_set: R.int(1, 100000),
      from_egg_stock: R.bool(),
      hatch_date: R.date(),
      chicks_hatched: R.int(0, 100000),
      chicks_batch_id: ref('batches'),
      note: R.text(500),
    },
    {
      required: ['species_id', 'method', 'set_date', 'eggs_set'],
      defaults: { method: 'hen', from_egg_stock: 0 },
      permissions: { admin: 'crud', owner: 'crud', manager: { read: true, create: true, update: true, delete: false }, viewer: 'r' },
      fillLater: { manager: ['hatch_date', 'chicks_hatched', 'chicks_batch_id'] },
      indexes: ['farm_id', 'batch_id'],
      check: (r) =>
        r.chicks_hatched != null && r.chicks_hatched > r.eggs_set
          ? { code: 'hatched_more', message: 'More chicks than eggs set' }
          : r.hatch_date && r.hatch_date < r.set_date
            ? { code: 'hatch_before_set', message: 'The hatch is before the eggs were set' }
            : notFuture(r.set_date) || notFuture(r.hatch_date),
    }
  ),

  // A batch changes building (a henhouse to another one of the farm). Without `heads`,
  // the whole batch moves: its building is the one of its last move (plotOf). With
  // `heads`, part of it moves: they start a new batch (`new_batch_id`, made by the
  // phone first) and leave the headcount of this one (shared/livestock.js).
  batch_moves: record(
    { batch_id: ref('batches'), date: R.date(), to_plot_id: ref('plots'), heads: R.int(1, 1000000), new_batch_id: ref('batches'), note: R.text(500) },
    {
      required: ['batch_id', 'date', 'to_plot_id'],
      indexes: ['farm_id', 'batch_id'],
      check: (r) =>
        r.heads && !r.new_batch_id
          ? { code: 'move_needs_batch', message: 'Part of a batch moves into a new batch' }
          : r.new_batch_id && r.new_batch_id === r.batch_id
            ? { code: 'move_same_batch', message: 'A batch can’t move into itself' }
            : notFuture(r.date),
    }
  ),

  // An animal followed one by one changes housing; its housing is the one of its last
  // move, else the one it was placed in (shared/livestock.js housingOf).
  animal_moves: record(
    { animal_id: ref('animals'), date: R.date(), to_plot_id: ref('plots'), note: R.text(500) },
    {
      required: ['animal_id', 'date', 'to_plot_id'],
      indexes: ['farm_id', 'animal_id'],
      check: (r) => notFuture(r.date),
    }
  ),

  // ---------- stock and feed ----------

  // The stock ledger. Levels are never stored: entries and the opening inventory add,
  // exits, losses and "consumed or given" remove, a count sets the level (its gap with
  // the computed level is a control). `unit_id` empty means kg (rows the app makes).
  // A feed exit towards a batch or an animal carries the number of the bag it came
  // from and two photos (bag on the scale, feeders); the phone requires them, the
  // server keeps a real exit without them and the owner sees an alert. The capture time
  // and position come from the phone and never change; received_at is set by the server.
  stock_movements: record(
    {
      date: R.date(),
      type: R.enum(ENUMS.stock_type),
      item_id: ref('items'),
      quantity: R.num(0, 10000000),
      unit_id: ref('units'),
      total_cost: R.money(),
      supplier_id: ref('suppliers'),
      batch_id: ref('batches'),
      animal_id: ref('animals'),
      feed_batch_id: ref('feed_batches_made'),
      account_id: ref('money_accounts'),
      event_id: ref('livestock_events'),
      // Feed given to several batches and animals at once: every exit of it carries the
      // same id, and the two photos taken once are on the first one (shared/stock.js).
      group_id: R.id(),
      bag_number: R.int(1, 1000000),
      lot_number: R.text(40),
      expiry_date: R.date(),
      captured_at: R.int(0, 9999999999999),
      gps_lat: R.num(-90, 90),
      gps_lng: R.num(-180, 180),
      gps_accuracy: R.num(0, 1000000),
      // The store it went into or came out of; a transfer goes to `to_store_id`.
      store_id: ref('plots'),
      to_store_id: ref('plots'),
      loss_cause: R.enum(ENUMS.loss_cause),
      note: R.text(500),
    },
    {
      required: ['date', 'type', 'item_id', 'quantity'],
      createRefCheck: (r, ref) => storeProblem(ref('store_id')) || storeProblem(ref('to_store_id')),
      money: ['total_cost'],
      serverCols: ['received_at'],
      immutableAfterCreate: ['farm_id', 'feed_batch_id', 'group_id', 'captured_at', 'gps_lat', 'gps_lng', 'gps_accuracy'],
      // Movements made by "feed made on the farm" go with it when it is deleted.
      parent: { table: 'feed_batches_made', col: 'feed_batch_id', cascade: true, optional: true },
      indexes: ['farm_id', 'item_id', 'batch_id', 'animal_id', 'feed_batch_id', 'event_id', 'group_id'],
      // Bought with the owner's bank or tontine: a manager sees the stock, not the money.
      onOwnerAccount: { col: 'account_id', mask: ['total_cost', 'account_id'] },
      check: (r) => {
        if (r.batch_id && r.animal_id) return { code: 'one_target', message: 'Choose either a batch or an animal' };
        if (r.account_id && !(r.type === 'entry' && r.total_cost > 0)) return { code: 'paid_entry_only', message: 'Only an entry with its cost is paid from an account' };
        if ((r.lot_number || r.expiry_date) && !['entry', 'opening_inventory'].includes(r.type)) return { code: 'expiry_entry_only', message: 'The lot and expiry date go with what comes into the stock' };
        if ((r.batch_id || r.animal_id) && r.type !== 'exit') return { code: 'target_exit_only', message: 'Only an exit goes to a batch or an animal' };
        if (r.type !== 'count' && !(r.quantity > 0)) return { code: 'quantity_required', message: 'Give a quantity above 0' };
        if (r.type === 'transfer' && (!r.store_id || !r.to_store_id || r.store_id === r.to_store_id)) return { code: 'transfer_stores', message: 'Choose the store it leaves and another store it goes to' };
        if (r.to_store_id && r.type !== 'transfer') return { code: 'transfer_only', message: 'Only a transfer goes to another store' };
        if (r.loss_cause && r.type !== 'loss') return { code: 'loss_cause_only', message: 'Only a loss has a cause' };
        return notFuture(r.date);
      },
    }
  ),

  // Feed made on the farm. The phone saves it with its movements: the feed made comes
  // into stock, the ingredients of the formula go out (feed_batch_id points here). With
  // no formula it is a mix ground in the farm's machine: the products put in go out of
  // the stock, the plants grown on the farm go in free (farm_plants_kg), and the mix
  // comes in at the weight it came out of the machine.
  feed_batches_made: record(
    {
      date: R.date(),
      feed_id: ref('items'),
      formula_id: ref('feed_formulas'),
      quantity_kg: R.num(0.1, 1000000),
      farm_plants_kg: R.num(0, 1000000),
      total_cost: R.money(),
      note: R.text(500),
    },
    { required: ['date', 'feed_id', 'quantity_kg'], money: ['total_cost'], immutableAfterCreate: ['farm_id', 'formula_id'], check: (r) => notFuture(r.date) }
  ),

  // The numbered, signed bags the owner hands over on Saturday. Numbers never start
  // again at 1 on a farm. The manager receives the numbers to choose from when he gives
  // feed, never the owner's check (state, date, note).
  feed_bags: record(
    {
      handover_date: R.date(),
      bag_number: R.int(1, 1000000),
      feed_id: ref('items'),
      weight_kg: R.num(0.1, 1000),
      handed_over_by: R.text(80),
      state: R.enum(ENUMS.bag_state),
      check_date: R.date(),
      note: R.text(500),
    },
    {
      required: ['handover_date', 'bag_number', 'feed_id', 'weight_kg'],
      defaults: { weight_kg: 50 },
      permissions: { admin: 'crud', owner: 'crud', manager: 'r' },
      visibleTo: ['admin', 'owner', 'manager'],
      hiddenColumns: { manager: ['handed_over_by', 'state', 'check_date', 'note'] },
      check: (r) => notFuture(r.handover_date) || notFuture(r.check_date),
      siblings: unique('bag_number', 'bag_taken'),
    }
  ),

  // ---------- money ----------
  // Amounts are whole F CFA. Balances, credits and what is left to pay are never stored:
  // they are computed from these rows (shared/money.js). The activity of a row is a
  // species or a crop; neither means "General" (shared between activities).

  // Products taken out of the stock to be sold in town by the owner (eggs, mostly): the
  // quantity leaves the stock on `date`; on `back_date` the unsold part (`returned`)
  // comes back and `broken` is what was lost on the way. The sales made in town point
  // here (sales.trip_id) and don't leave the stock a second time. What is neither sold,
  // broken nor returned is missing: an alert for the owner (shared/stock.js tripBalance).
  // Its transport (fuel, taxi-moto…) is cash entries and owner expenses that point here.
  town_trips: record(
    {
      date: R.date(),
      item_id: ref('items'),
      quantity: R.num(0.01, 10000000),
      unit_id: ref('units'),
      back_date: R.date(),
      returned: R.num(0, 10000000),
      broken: R.num(0, 10000000),
      note: R.text(500),
    },
    {
      required: ['date', 'item_id', 'quantity'],
      indexes: ['farm_id', 'item_id'],
      check: (r) => {
        if ((r.returned || 0) + (r.broken || 0) > r.quantity) return { code: 'trip_more_back', message: 'More came back or broke than left' };
        if ((r.returned || r.broken) && !r.back_date) return { code: 'trip_back_date', message: 'Give the day it came back' };
        if (r.back_date && r.back_date < r.date) return { code: 'trip_back_before', message: 'It came back before it left' };
        return notFuture(r.date) || notFuture(r.back_date);
      },
    }
  ),

  // A sale. Paid now defaults to the amount; the rest is the customer's credit. Heads sold
  // from a batch lower its headcount, and a sold animal leaves the herd: no second entry.
  // The phone refuses a sale above the headcount or during a medicine's withdrawal
  // period; the server keeps a real sale anyway and the owner sees an alert.
  sales: record(
    {
      date: R.date(),
      customer_id: ref('customers'),
      item_id: ref('items'),
      quantity: R.num(0.01, 10000000),
      unit_id: ref('units'),
      unit_price: R.money(),
      paid_now: R.money(),
      account_id: ref('money_accounts'),
      sms_reference: R.text(60),
      batch_id: ref('batches'),
      animal_id: ref('animals'),
      quantity_heads: R.int(1, 1000000),
      trip_id: ref('town_trips'),
      // The store (magasin, grenier) the product came out of.
      store_id: ref('plots'),
      // Why it was sold under the reference price (shared/prices.js): asked by the phone,
      // shown to the owner in the Saturday control. A sale is never refused for its price.
      low_price_reason: R.text(300),
      note: R.text(500),
    },
    {
      required: ['date', 'item_id', 'quantity', 'unit_price', 'paid_now'],
      money: ['unit_price', 'paid_now'],
      indexes: ['farm_id', 'customer_id', 'batch_id', 'animal_id', 'trip_id'],
      // A sale paid into the bank still takes the heads out of the herd on the
      // manager's phone, without its amount.
      onOwnerAccount: { col: 'account_id', mask: ['unit_price', 'paid_now', 'account_id', 'sms_reference'] },
      check: (r) => {
        if (r.batch_id && r.animal_id) return { code: 'one_target', message: 'Choose either a batch or an animal' };
        if (r.trip_id && (r.batch_id || r.animal_id)) return { code: 'trip_product', message: 'A sale in town is of products taken from the stock' };
        if (r.batch_id && !r.quantity_heads) return { code: 'count_required', message: 'Say how many animals' };
        if (r.animal_id && r.quantity_heads > 1) return { code: 'one_animal', message: 'An animal is one head' };
        const amount = Math.round((r.quantity || 0) * (r.unit_price || 0));
        if (r.paid_now > amount) return { code: 'paid_more', amount, message: 'Paid now is more than the amount' };
        if (r.paid_now > 0 && !r.account_id) return { code: 'account_required', message: 'Say where the money went' };
        if (r.paid_now < amount && !r.customer_id) return { code: 'customer_required', message: 'A sale on credit needs a customer' };
        if (r.store_id && (r.batch_id || r.animal_id || r.trip_id)) return { code: 'store_product', message: 'Only a product sold from the farm comes out of a store' };
        return notFuture(r.date);
      },
      createRefCheck: (r, ref) => storeProblem(ref('store_id')),
    }
  ),

  // A price seen at the market (approximate): noted by the owner or the manager, it gives
  // the curve of prices by month and the advice to sell now or keep (shared/prices.js).
  market_prices: record(
    { date: R.date(), item_id: ref('items'), unit_id: ref('units'), price: R.money({ min: 1 }), place: R.text(80), note: R.text(300) },
    { required: ['date', 'item_id', 'unit_id', 'price'], money: ['price'], indexes: ['farm_id', 'item_id'], check: (r) => notFuture(r.date) }
  ),

  // A customer pays back (part of) their credit.
  repayments: record(
    { date: R.date(), customer_id: ref('customers'), amount: R.money({ min: 1 }), account_id: ref('money_accounts'), sms_reference: R.text(60), note: R.text(500) },
    { required: ['date', 'customer_id', 'amount', 'account_id'], money: ['amount'], indexes: ['farm_id', 'customer_id'], onOwnerAccount: { col: 'account_id' }, check: (r) => notFuture(r.date) }
  ),

  // Money in and out of an account (cash, Flooz…): expenses, the owner's contributions,
  // casual labour, transfers between accounts (two rows, category "Transfer").
  cash_entries: record(
    {
      date: R.date(),
      account_id: ref('money_accounts'),
      direction: R.enum(ENUMS.cash_direction),
      category_id: ref('categories'),
      amount: R.money({ min: 1 }),
      species_id: ref('species'),
      crop_id: ref('crops'),
      batch_id: ref('batches'),
      animal_id: ref('animals'),
      reference: R.text(60),
      fixed_charge_id: ref('fixed_charges'),
      trip_id: ref('town_trips'),
      note: R.text(500),
    },
    {
      required: ['date', 'account_id', 'direction', 'category_id', 'amount'],
      money: ['amount'],
      indexes: ['farm_id', 'account_id', 'fixed_charge_id', 'trip_id', 'batch_id', 'animal_id'],
      onOwnerAccount: { col: 'account_id' },
      check: (r) =>
        r.trip_id && r.direction !== 'out'
          ? { code: 'trip_cost_out', message: 'The transport of a trip is money out' }
          : r.batch_id && r.animal_id
            ? { code: 'one_target', message: 'Choose either a batch or an animal' }
            : (r.batch_id || r.animal_id) && (r.direction !== 'out' || r.crop_id)
              ? { code: 'target_expense', message: 'Only an expense of the animals is for a batch or an animal' }
              : oneActivity(r) || notFuture(r.date),
    }
  ),

  // A visit of the vet: who came, what for, what he found and prescribed, his fee (paid
  // from an account, it counts in the cost of the batch or animal seen, else in the
  // species' or the farm's). The manager adds it with a photo of the bill or the
  // prescription and never changes it; the owner corrects.
  vet_visits: record(
    {
      date: R.date(),
      vet_name: R.text(80, { min: 1 }),
      vet_phone: R.text(30),
      batch_id: ref('batches'),
      animal_id: ref('animals'),
      species_id: ref('species'),
      reason: R.text(300),
      diagnosis: R.text(1000),
      prescription: R.text(1000),
      fee: R.money(),
      account_id: ref('money_accounts'),
      next_visit: R.date(),
      note: R.text(500),
    },
    {
      required: ['date', 'vet_name'],
      money: ['fee'],
      indexes: ['farm_id', 'batch_id', 'animal_id'],
      onOwnerAccount: { col: 'account_id', mask: ['fee', 'account_id'] },
      check: (r) =>
        r.batch_id && r.animal_id
          ? { code: 'one_target', message: 'Choose either a batch or an animal' }
          : r.next_visit && r.date && r.next_visit < r.date
            ? { code: 'next_before', message: 'The next visit is before this one' }
            : paidFrom(r.fee, r) || notFuture(r.date),
    }
  ),

  // What the owner pays from his own pocket: counts in costs and margins, never in the
  // manager's cash, never seen by the manager.
  owner_expenses: record(
    {
      date: R.date(),
      category_id: ref('categories'),
      amount: R.money({ min: 1 }),
      species_id: ref('species'),
      crop_id: ref('crops'),
      fixed_charge_id: ref('fixed_charges'),
      trip_id: ref('town_trips'),
      reference: R.text(60),
      note: R.text(500),
    },
    { ...OWNER_ONLY, required: ['date', 'category_id', 'amount'], money: ['amount'], indexes: ['farm_id', 'fixed_charge_id', 'trip_id'], check: (r) => oneActivity(r) || notFuture(r.date) }
  ),

  // A payment by the owner that the farm need not pay back (a gift, capital he puts in
  // for good): left out of what the farm owes him (shared/money.js ownerAdvances).
  // Ticking "to pay back" again deletes the row, with no reason asked.
  owner_waivers: {
    scope: 'farm_id',
    parent: { tables: ADVANCE_TABLES, tableCol: 'source_table', col: 'source_id', cascade: true },
    cols: { farm_id: R.id(), source_table: R.enum(ADVANCE_TABLES), source_id: R.id(), note: R.text(300) },
    required: ['farm_id', 'source_table', 'source_id'],
    immutableAfterCreate: ['farm_id', 'source_table', 'source_id'],
    ...OWNER_ONLY,
    keepDeleteReason: false,
    indexes: ['farm_id', 'source_id'],
    siblings: { col: 'source_id', check: (r, others) => (others.length ? { code: 'already_waived', message: 'This payment is already left out' } : null) },
  },

  // Monthly charges (salaries, guard, the owner's Saturday travel, phone credit). Paid by
  // cash entries or owner expenses that point to them; a charge whose usual account is
  // "Paid by owner" counts as paid by itself.
  fixed_charges: record(
    {
      name: R.text(80, { min: 1 }),
      worker_id: ref('workers'),
      amount_per_month: R.money({ min: 1 }),
      payment_day: R.int(1, 28),
      species_id: ref('species'),
      crop_id: ref('crops'),
      start_date: R.date(),
      end_date: R.date(),
      usual_account_id: ref('money_accounts'),
      note: R.text(500),
    },
    {
      ...OWNER_ONLY,
      required: ['name', 'amount_per_month', 'payment_day', 'start_date'],
      defaults: { payment_day: 1 },
      money: ['amount_per_month'],
      check: (r) => (r.end_date && r.start_date && r.end_date < r.start_date ? { code: 'end_before_start', message: 'The end is before the start' } : oneActivity(r)),
    }
  ),

  // Things bought to last (a building, a pump, breeding animals…): their cost is spread
  // over their useful life in the margins.
  investments: record(
    {
      date: R.date(),
      what: R.text(120, { min: 1 }),
      type: R.enum(ENUMS.investment_type),
      species_id: ref('species'),
      crop_id: ref('crops'),
      amount: R.money({ min: 1 }),
      account_id: ref('money_accounts'),
      useful_life_years: R.int(1, 50),
      note: R.text(500),
    },
    { ...OWNER_ONLY, required: ['date', 'what', 'type', 'amount'], money: ['amount'], check: (r) => oneActivity(r) || notFuture(r.date) }
  ),

  // ---------- crops and weather ----------

  // A crop on a plot from sowing to the end of its harvests. The expected harvest date,
  // what was harvested and the rain since sowing are computed (shared/fieldwork.js).
  crop_cycles: record(
    {
      code: R.text(40, { min: 1 }),
      plot_id: ref('plots'),
      crop_id: ref('crops'),
      sowing_date: R.date(),
      area_m2: R.num(0, 100000000),
      beds: R.int(0, 100000),
      status: R.enum(ENUMS.crop_status),
      note: R.text(500),
    },
    {
      required: ['code', 'crop_id', 'sowing_date', 'status'],
      defaults: { status: 'in_progress' },
      indexes: ['farm_id', 'crop_id'],
      siblings: unique('code', 'cycle_code_taken'),
      check: (r) => notFuture(r.sowing_date),
    }
  ),

  // A harvest of a cycle: it comes into stock by itself (shared/stock.js counts it).
  harvests: record(
    { date: R.date(), cycle_id: ref('crop_cycles'), item_id: ref('items'), quantity: R.num(0.01, 10000000), unit_id: ref('units'), store_id: ref('plots'), task_id: ref('work_tasks'), note: R.text(500) },
    {
      required: ['date', 'cycle_id', 'item_id', 'quantity'],
      parent: { table: 'crop_cycles', col: 'cycle_id', cascade: true },
      indexes: ['farm_id', 'cycle_id', 'item_id', 'task_id'],
      check: (r) => notFuture(r.date),
      createRefCheck: (r, ref) => storeProblem(ref('store_id')),
    }
  ),

  // One row per rainy day: how strong, and the millimetres if there is a rain gauge.
  rainfall: record(
    { date: R.date(), strength: R.enum(ENUMS.rain_strength), mm: R.num(0, 1000), note: R.text(500) },
    { required: ['date', 'strength'], siblings: unique('date', 'rain_day_taken'), check: (r) => notFuture(r.date) }
  ),

  // A soil analysis of a plot: optional (every 3 to 5 years), never needed to grow a
  // crop. The lab's main results and a photo of its bulletin. N, P and K are written as
  // on the bulletin (labs use different units), the pH and organic matter as numbers.
  soil_tests: record(
    {
      date: R.date(),
      plot_id: ref('plots'),
      lab: R.text(100),
      ph: R.num(0, 14, { decimals: 1 }),
      organic_matter: R.num(0, 1, { percent: true }),
      nitrogen: R.text(40),
      phosphorus: R.text(40),
      potassium: R.text(40),
      note: R.text(500),
    },
    {
      required: ['date', 'plot_id'],
      indexes: ['farm_id', 'plot_id'],
      check: (r) => notFuture(r.date),
    }
  ),

  // ---------- water and energy ----------

  // Fuel bought (litres, cost, account) and pumping (hours, tanks filled, litres used).
  // With a solar pump or the mains there is no fuel: only the pumping is written.
  // A run of the generator (pumping, or another use) gives its hours from the start and
  // end times or from the hour meter; a count is the litres measured in the can.
  fuel_log: record(
    {
      date: R.date(),
      operation: R.enum(ENUMS.fuel_operation),
      litres: R.num(0, 100000),
      purchase_cost: R.money(),
      account_id: ref('money_accounts'),
      pumping_hours: R.num(0, 24),
      tanks_filled: R.int(0, 1000),
      start_time: R.text(5, { pattern: TIME_PATTERN }),
      end_time: R.text(5, { pattern: TIME_PATTERN }),
      meter_start: R.num(0, 1000000),
      meter_end: R.num(0, 1000000),
      plot_id: ref('plots'),
      note: R.text(500),
    },
    {
      required: ['date', 'operation'],
      money: ['purchase_cost'],
      indexes: ['farm_id', 'account_id', 'plot_id'],
      check: (r) => {
        const run = r.operation === 'pumping' || r.operation === 'other_use';
        if (r.operation === 'fuel_purchase') {
          if (!(r.litres > 0)) return { code: 'litres_required', message: 'Give the litres bought' };
          if (!r.purchase_cost) return { code: 'cost_required', message: 'Give the price paid' };
          if (!r.account_id) return { code: 'account_required', message: 'Say where the money went' };
        }
        if (r.operation === 'pumping' && !(r.tanks_filled > 0) && !r.plot_id) return { code: 'tanks_required', message: 'Give the number of tanks filled or the plot watered' };
        if (r.operation === 'fuel_count' && r.litres == null) return { code: 'litres_required', message: 'Give the litres in the can' };
        if (!run && (r.start_time || r.end_time || r.meter_start != null || r.meter_end != null || r.pumping_hours != null))
          return { code: 'not_a_run', message: 'Only a run of the generator has hours' };
        if (r.operation !== 'pumping' && (r.tanks_filled || r.plot_id)) return { code: 'not_a_pumping', message: 'Only a pumping fills tanks or waters a plot' };
        if (!r.start_time !== !r.end_time) return { code: 'both_times', message: 'Give both the start and the end time' };
        if ((r.meter_start == null) !== (r.meter_end == null)) return { code: 'both_meters', message: 'Give the hour meter before and after' };
        if (r.meter_start != null && (r.meter_end < r.meter_start || r.meter_end - r.meter_start > 24))
          return { code: 'meter_order', message: 'The hour meter after must be at most 24 hours above the one before' };
        if (r.operation === 'other_use' && !(r.pumping_hours > 0)) return { code: 'hours_required', message: 'Give how long the generator ran' };
        return notFuture(r.date);
      },
    }
  ),

  // ---------- staff ----------

  // A worker's day (or half day) on the farm, for an activity. Cost: days x daily rate.
  attendance: record(
    { date: R.date(), worker_id: ref('workers'), days: R.num(0.5, 1), task: R.text(80), species_id: ref('species'), crop_id: ref('crops'), task_id: ref('work_tasks'), note: R.text(500) },
    {
      required: ['date', 'worker_id', 'days'],
      indexes: ['farm_id', 'worker_id', 'task_id'],
      immutableAfterCreate: ['farm_id', 'task_id'],
      // Days are added to a task until the owner has approved or refused it.
      createRefCheck: (r, ref) => {
        const task = r.task_id && ref('task_id');
        if (!task) return null;
        if (task.review) return { code: 'task_closed', message: 'This task was already checked by the owner' };
        return r.date < task.date ? { code: 'before_task', message: 'This day is before the task started' } : null;
      },
      siblings: {
        col: 'farm_id',
        check: (r, others) => {
          const same = others.filter((o) => o.worker_id === r.worker_id && o.date === r.date).reduce((n, o) => n + (o.days || 0), 0);
          return same + (r.days || 0) > 1 ? { code: 'already_present', message: 'This worker already has a full day on this date' } : null;
        },
      },
      check: (r) => (r.days !== 0.5 && r.days !== 1 ? { code: 'half_or_full', message: 'A day or a half day' } : oneActivity(r) || notFuture(r.date)),
    }
  ),

  // The daily roll call's proof: a photo of the workers present, taken in the app (its
  // time and position on the attachment, kind 'group'). The days themselves are the
  // attendance rows of that date; the owner sees the two side by side (worktasks.js).
  roll_calls: record({ date: R.date(), note: R.text(300) }, { required: ['date'], check: (r) => notFuture(r.date) }),

  // The owner's surprise phone call to a day labourer picked at random: did he work on
  // `day`? Never sent to the manager, who must not know who is called.
  worker_checks: record(
    { date: R.date(), worker_id: ref('workers'), day: R.date(), result: R.enum(ENUMS.call_result), note: R.text(300) },
    { ...OWNER_ONLY, required: ['date', 'worker_id', 'day', 'result'], indexes: ['farm_id', 'worker_id'], check: (r) => notFuture(r.date) || notFuture(r.day) }
  ),

  // Wages paid (or an advance). What each worker is still owed is computed.
  payments: record(
    { date: R.date(), worker_id: ref('workers'), amount: R.money({ min: 1 }), account_id: ref('money_accounts'), advance: R.bool(), task_id: ref('work_tasks'), note: R.text(500) },
    {
      required: ['date', 'worker_id', 'amount', 'account_id'],
      defaults: { advance: 0 },
      money: ['amount'],
      indexes: ['farm_id', 'worker_id', 'account_id', 'task_id'],
      // The pay of a task goes out only once the owner has approved it.
      createRefCheck: (r, ref) =>
        r.task_id && ref('task_id')?.review !== 'approved' ? { code: 'task_not_approved', message: 'The owner has not approved this task yet' } : null,
      check: (r) => notFuture(r.date),
    }
  ),

  // A day labourers' task, paid once the owner has checked it: what to do, where, how
  // much (500 cuttings, 2 000 m²…) and the agreed price for the whole task (none: the
  // days at each worker's daily rate). Proof photos (before, after, the group) hang off
  // it; the workers' days are attendance rows with task_id. Only the owner and the
  // admin approve or refuse (with a reason); the manager reports an error instead.
  work_tasks: record(
    {
      date: R.date(),
      title: R.text(80, { min: 1 }),
      species_id: ref('species'),
      crop_id: ref('crops'),
      // The field and season it is for (MAIS-2026-1): its labour cost per hectare.
      cycle_id: ref('crop_cycles'),
      plot_id: ref('plots'),
      quantity: R.num(0, 100000000),
      unit: R.text(30),
      price: R.money(),
      note: R.text(500),
      review: R.enum(ENUMS.task_review),
      review_note: R.text(300),
    },
    {
      required: ['date', 'title'],
      money: ['price'],
      indexes: ['farm_id', 'cycle_id'],
      createRefCheck: (r, ref) => {
        const cycle = r.cycle_id && ref('cycle_id');
        return cycle && r.crop_id && cycle.crop_id !== r.crop_id ? { code: 'cycle_crop', message: 'This crop is not the one of the chosen field' } : null;
      },
      writableBy: { review: ['admin', 'owner'], review_note: ['admin', 'owner'] },
      check: (r) =>
        r.review === 'refused' && String(r.review_note || '').trim().length < 3
          ? { code: 'refusal_reason', message: 'Say why the task is refused' }
          : r.quantity != null && !String(r.unit || '').trim()
            ? { code: 'unit_required', message: 'Give the unit of the quantity' }
            : oneActivity(r) || notFuture(r.date),
    }
  ),

  // ---------- machines and equipment ----------

  // A durable thing of the farm (generator, pump, grinder, motorbike, sprayer, tools, a
  // building…): what it is, where it is kept, how often it needs a service. Its state,
  // hours, next service and remaining value are computed (shared/machines.js). The owner
  // adds and changes it; the manager sees it and records what happens to it. Its price
  // (the investment), its value and its fuel per hour stay the owner's.
  machines: {
    scope: 'farm_id',
    cols: {
      farm_id: R.id(),
      name: name(),
      kind: R.enum(ENUMS.machine_kind),
      brand_model: R.text(80),
      serial: R.text(60),
      site_id: ref('sites'),
      store_id: ref('plots'),
      species_id: ref('species'),
      crop_id: ref('crops'),
      since_date: R.date(),
      pumps_water: R.bool(),
      fuel: R.enum(ENUMS.generator_fuel),
      l_per_hour: R.num(0, 100),
      service_every_hours: R.num(1, 100000),
      service_every_days: R.int(1, 3650),
      service_what: R.text(120),
      investment_id: ref('investments'),
      opening_value: R.money(),
      note: R.text(500),
    },
    required: ['farm_id', 'name', 'kind'],
    defaults: { pumps_water: 0 },
    money: ['opening_value'],
    immutableAfterCreate: ['farm_id'],
    permissions: CATALOG_PERMISSIONS,
    hiddenColumns: { manager: MACHINE_OWNER_COLS, viewer: MACHINE_OWNER_COLS },
    indexes: ['farm_id'],
    check: (r) =>
      r.pumps_water && !['generator', 'water_pump'].includes(r.kind)
        ? { code: 'pumps_water_kind', message: 'Only a generator or a pump pumps the water' }
        : oneActivity(r) || notFuture(r.since_date),
    createRefCheck: (r, ref) => storeProblem(ref('store_id')),
    siblings: unique('name', 'machine_name_taken'),
  },

  // What happens to a machine: a breakdown (the manager, with a photo), its repair or a
  // service (with what it cost and the account that paid), a run (hours, fuel), the
  // Saturday check, a loss or a theft (with a reason), found again, sold or scrapped
  // (the owner). The manager adds them and never changes them; the owner corrects.
  machine_events: record(
    {
      date: R.date(),
      machine_id: ref('machines'),
      type: R.enum(ENUMS.machine_event),
      hours: R.num(0, 1000),
      meter: R.num(0, 10000000),
      litres: R.num(0, 10000),
      cost: R.money(),
      account_id: ref('money_accounts'),
      note: R.text(500),
    },
    {
      required: ['date', 'machine_id', 'type'],
      parent: { table: 'machines', col: 'machine_id', cascade: true },
      money: ['cost'],
      indexes: ['farm_id', 'machine_id', 'account_id'],
      immutableAfterCreate: ['farm_id', 'machine_id'],
      onOwnerAccount: { col: 'account_id', mask: ['cost', 'account_id'] },
      // Selling or scrapping a machine is the owner's decision.
      roleCheck: (r, role) => (OWNER_EVENTS.includes(r.type) && !['admin', 'owner'].includes(role) ? { code: 'owner_event', message: 'Only the owner says a machine is sold or scrapped' } : null),
      check: (r) => {
        if (WHY_EVENTS.includes(r.type) && String(r.note || '').trim().length < 3) return { code: 'machine_why', message: 'Say what happened' };
        if (r.type !== 'run' && (r.hours != null || r.litres != null)) return { code: 'machine_not_run', message: 'Only a run of the machine has hours and fuel' };
        if (r.type === 'run' && !(r.hours > 0) && r.meter == null) return { code: 'machine_hours', message: 'Give how long the machine ran or the meter' };
        if (r.cost && !PAID_EVENTS.includes(r.type)) return { code: 'not_paid', message: 'Only a repair, a service or the fuel of a run is paid' };
        return paidFrom(r.cost, r) || notFuture(r.date);
      },
    }
  ),

  // ---------- control ----------

  // The manager's only way to fix a mistake: "Report an error" on a record. The owner
  // corrects the record (kept in change_log) or refuses, with an answer.
  correction_requests: {
    scope: 'farm_id',
    parent: { tables: CORRECTABLE, tableCol: 'record_table', col: 'record_id', cascade: true },
    cols: {
      farm_id: R.id(),
      record_table: R.enum(CORRECTABLE),
      record_id: R.id(),
      message: R.text(1000, { min: 1 }),
      proposed_value: R.text(300),
      status: R.enum(ENUMS.correction_status),
      answer: R.text(1000),
    },
    required: ['farm_id', 'record_table', 'record_id', 'message', 'status'],
    defaults: { status: 'open' },
    immutableAfterCreate: ['farm_id', 'record_table', 'record_id', 'message', 'proposed_value'],
    writableBy: { status: ['admin', 'owner'], answer: ['admin', 'owner'] },
    permissions: { admin: 'crud', owner: 'crud', manager: 'cr', viewer: 'r' },
    indexes: ['farm_id', 'record_id'],
  },

  // Every correction and deletion: who, when, old and new values, reason. Written by
  // the server only; the owner and the admin read it.
  change_log: {
    scope: 'farm_id',
    serverManaged: true,
    cols: {
      farm_id: R.id(),
      table_name: R.text(40),
      row_id: R.id(),
      op: R.enum(['update', 'delete']),
      changes: R.text(100000), // JSON { column: [old, new] }
      reason: R.text(500),
    },
    permissions: { admin: 'r', owner: 'r' },
    visibleTo: ['admin', 'owner'],
    indexes: ['farm_id', 'row_id'],
  },

  // The weather forecast of each day at the farm's position (Open-Meteo), written by
  // the server every evening (src/weather.js); read by everyone on the farm, for the
  // weather alerts (shared/weather.js). id = <farm id>-<YYYY-MM-DD>.
  weather_forecasts: {
    scope: 'farm_id',
    serverManaged: true,
    cols: {
      farm_id: R.id(),
      date: R.date(),
      rain_mm: R.num(0, 10000),
      rain_chance: R.num(0, 1, { percent: true }),
      wind_kmh: R.num(0, 1000),
      gust_kmh: R.num(0, 1000),
      temp_max_c: R.num(-100, 100),
      temp_min_c: R.num(-100, 100),
      weather_code: R.int(0, 1000),
    },
    permissions: { admin: 'r', owner: 'r', manager: 'r', viewer: 'r' },
    indexes: ['farm_id'],
  },

  // Photo and file metadata. The bytes live in R2 under att/<id>; `uploaded` is set
  // by the server once they arrive. Photos never change once taken: the manager can
  // add one to any record, only the owner (or admin) removes one.
  attachments: {
    scope: 'farm_id',
    files: true,
    parent: { tables: WITH_PHOTOS, tableCol: 'parent_table', col: 'parent_id', cascade: true },
    cols: {
      farm_id: R.id(),
      parent_table: R.enum(WITH_PHOTOS),
      parent_id: R.id(),
      name: R.text(200, { min: 1 }),
      // A plain type/subtype (image/jpeg): it becomes a response header when the file is opened.
      mime: R.text(100, { min: 1, pattern: '^[A-Za-z0-9.+-]+/[A-Za-z0-9.+-]+$' }),
      size: R.int(1, 10 * 1024 * 1024),
      width: R.int(0, 20000),
      height: R.int(0, 20000),
      kind: R.enum(ENUMS.photo_kind),
      // Proof photos: the phone's clock when added, the file's own time, the position.
      captured_at: R.int(0, 9999999999999),
      taken_at: R.int(0, 9999999999999),
      gps_lat: R.num(-90, 90),
      gps_lng: R.num(-180, 180),
      gps_accuracy: R.num(0, 1000000),
    },
    required: ['farm_id', 'parent_table', 'parent_id', 'name', 'mime', 'size'],
    // The stored bytes are checked against these details, so they never change.
    immutableAfterCreate: ['farm_id', 'parent_table', 'parent_id', 'name', 'mime', 'size', 'width', 'height', 'kind', 'captured_at', 'taken_at', 'gps_lat', 'gps_lng', 'gps_accuracy'],
    // The weight read by the server on a photo of the scale (src/scale.js) is the
    // owner's control: the manager and the viewer never receive it.
    serverCols: ['uploaded', ...SCALE_READ_COLS],
    hiddenColumns: { manager: SCALE_READ_COLS, viewer: SCALE_READ_COLS },
    permissions: {
      admin: { read: true, create: true, update: false, delete: true },
      owner: { read: true, create: true, update: false, delete: true },
      manager: { read: true, create: true, update: false, delete: false },
      viewer: 'r',
    },
    indexes: ['farm_id', 'parent_id'],
  },
};

export function formulaTotal(r) {
  return FORMULA_COLS.reduce((sum, c) => sum + (Number(r[c]) || 0), 0);
}

// ---------- helpers (used by server and phone) ----------

const LETTER = { c: 'create', r: 'read', u: 'update', d: 'delete' };

function expand(p) {
  if (typeof p === 'string') {
    const out = { read: false, create: false, update: false, delete: false };
    for (const ch of p) out[LETTER[ch]] = true;
    return out;
  }
  return { read: false, create: false, update: false, delete: false, ...(p || {}) };
}

// true, false or 'own' for this role, operation and table.
export function can(table, role, op) {
  const def = TABLES[table];
  if (!def || !role) return false;
  if (!visibleTo(table).includes(role)) return false;
  return expand(def.permissions[role])[op];
}

export const visibleTo = (table) => TABLES[table].visibleTo || ROLES;

// The owner's part of a row, for a role that doesn't see the owner's accounts:
// 'row' (not sent at all), a list of columns to send empty, or null (sent as it is).
// isOwnerAccount(id) says whether an account id is one of OWNER_ACCOUNT_KINDS.
export function ownerPart(table, row, isOwnerAccount) {
  if (table === 'money_accounts') return OWNER_ACCOUNT_KINDS.includes(row.kind) ? 'row' : null;
  const rule = TABLES[table]?.onOwnerAccount;
  if (!rule || !row[rule.col] || !isOwnerAccount(row[rule.col])) return null;
  return rule.mask || 'row';
}
// Tables whose rows can belong to the owner's accounts.
export const OWNER_ACCOUNT_TABLES = Object.keys(TABLES).filter((t) => TABLES[t].onOwnerAccount);
export const hiddenFor = (table, role) => TABLES[table].hiddenColumns?.[role] || [];
export const colNames = (table) => Object.keys(TABLES[table].cols);
export const SYNCED_TABLES = Object.keys(TABLES);
export const CATALOG_TABLES = SYNCED_TABLES.filter((t) => TABLES[t].catalog);
// Columns pointing to another row of the same farm: [[column, table], …].
export const refCols = (table) => Object.entries(TABLES[table].cols).filter(([, r]) => r.ref).map(([c, r]) => [c, r.ref]);
export const needsDeleteReason = (table) => TABLES[table].keepDeleteReason !== false;
// May this role write this column? (writableBy limits a few columns to some roles.)
// On a saved row, a role with fillLater may only fill in those columns, once.
export const fillsLater = (table, role) => TABLES[table]?.fillLater?.[role] || null;
export const canWriteCol = (table, role, col) => !TABLES[table].writableBy?.[col] || TABLES[table].writableBy[col].includes(role);

// Children whose parent is `table` (for cascading deletes).
export function childrenOf(table) {
  return SYNCED_TABLES.filter((t) => {
    const p = TABLES[t].parent;
    return p && p.cascade && (p.table === table || p.tables?.includes(table));
  });
}

// Sanity checks on the registry itself, run by the server tests.
export function registryErrors() {
  const errs = [];
  for (const [name, def] of Object.entries(TABLES)) {
    if (!def.scope) errs.push(`${name}: missing scope`);
    if (def.scope !== 'id' && !def.cols[def.scope]) errs.push(`${name}: scope column not in cols`);
    for (const r of def.required || []) if (!def.cols[r]) errs.push(`${name}: required ${r} not in cols`);
    for (const c of def.money || []) if (def.cols[c]?.type !== 'money') errs.push(`${name}: money ${c} is not a money column`);
    for (const c of def.immutableAfterCreate || []) if (!def.cols[c]) errs.push(`${name}: immutable ${c} not in cols`);
    // A row must never move to another farm: the role check uses the farm it ends up on.
    if (def.scope !== 'id' && !def.serverManaged && !(def.immutableAfterCreate || []).includes(def.scope))
      errs.push(`${name}: scope ${def.scope} must be immutableAfterCreate`);
    for (const role of Object.keys(def.permissions)) if (!ROLES.includes(role)) errs.push(`${name}: unknown role ${role}`);
    for (const [role, cols] of Object.entries(def.hiddenColumns || {}))
      for (const c of cols) if (!def.cols[c] && !def.serverCols?.includes(c)) errs.push(`${name}: hidden ${c} for ${role} not in cols`);
    if (def.parent?.table && !TABLES[def.parent.table]) errs.push(`${name}: unknown parent ${def.parent.table}`);
    if (def.parent && !def.cols[def.parent.col]) errs.push(`${name}: parent column not in cols`);
    for (const [c, t] of refCols(name)) if (!TABLES[t] || TABLES[t].scope !== 'farm_id') errs.push(`${name}: ${c} refers to unknown table ${t}`);
    for (const c of Object.keys(def.writableBy || {})) if (!def.cols[c]) errs.push(`${name}: writableBy ${c} not in cols`);
    for (const [role, cols] of Object.entries(def.fillLater || {})) {
      if (!ROLES.includes(role)) errs.push(`${name}: fillLater for unknown role ${role}`);
      for (const c of cols) if (!def.cols[c]) errs.push(`${name}: fillLater ${c} not in cols`);
    }
    if (def.siblings && !def.cols[def.siblings.col]) errs.push(`${name}: siblings column not in cols`);
    if (def.onOwnerAccount) {
      if (def.cols[def.onOwnerAccount.col]?.ref !== 'money_accounts') errs.push(`${name}: onOwnerAccount column must refer to money_accounts`);
      for (const c of def.onOwnerAccount.mask || []) if (!def.cols[c]) errs.push(`${name}: masked ${c} not in cols`);
    }
    if (def.catalog && def.scope !== 'farm_id') errs.push(`${name}: catalogs belong to a farm`);
    for (const c of Object.keys(def.cols))
      if (['id', 'seq', 'deleted', 'created_by', 'created_at', 'updated_by', 'updated_at'].includes(c)) errs.push(`${name}: ${c} is server-managed`);
  }
  return errs;
}
