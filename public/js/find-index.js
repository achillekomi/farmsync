// Every action « Où trouver… ? » knows: where it is and who may use it.
// [id, screen to open, path, condition]
// - The title is the text find.e.<id>, the extra search words find.w.<id> (i18n-find.js).
// - The path is made of text keys: the screens to go through, then after « | » the
//   buttons to touch once there (shown again in a message after the jump).
//   '@money' is the Money tab's name (« Finances » for the owner, « Ma caisse » for the manager).
// - No screen: the action is on many screens, only the path is shown.
// - {farm} in the screen is the farm's id: one result per farm where the condition holds.
// - The condition holds on one farm: every word must be true there. 'table' = may read
//   it, 'table+' = may add, 'table~' = may change, 'table-' = may delete; '@owner' = the
//   owner's side (dashboard, bank), '@manage' = owner or admin, '@admin' = admin,
//   '@crops', '@layers' and '@livestock' = the farm uses the crops, laying-hens or
//   livestock part (every action under the Livestock tab needs '@livestock'). Empty: everybody.
// Only to find a screen: the server still checks every change.

const LIST = [
  // Today
  ['feed', '#/today', 'nav.today > today.feed | today.give', 'stock_movements+ @livestock'],
  ['feedGroup', '#/today', 'nav.today > today.feed | group.open', 'stock_movements+ @livestock'],
  ['rain', '#/today', 'nav.today > today.farmWork | crops.rain', 'rainfall+ @crops'],
  ['pump', '#/today', 'nav.today > today.farmWork | water.pumping', 'fuel_log+'],
  ['roll', '#/today', 'nav.today > today.farmWork | staff.rollCall', 'attendance+ workers'],
  ['harvest', '#/crops', 'nav.crops | money.record > crops.harvest', 'harvests+ @crops'],
  ['board', '#/board', 'nav.today > board.open', '@owner'],
  ['margins', '#/board', 'nav.today > board.open | board.margins', '@owner'],
  ['losses', '#/board', 'nav.today > board.open | board.losses', '@owner'],
  ['share', '#/board', 'nav.today > board.open | board.share', '@owner'],
  ['testMail', '#/board', 'nav.today > board.open | board.testMail', '@owner'],
  ['roi', '#/board', 'nav.today > board.open | roi.title', '@owner'],
  ['control', '#/control', 'nav.today > board.open > control.screen', 'feed_bags~ @livestock'],
  ['water', '#/water', 'nav.today > water.title', 'fuel_log'],
  ['buyFuel', '#/water', 'nav.today > water.title | money.record > water.buyFuel', 'fuel_log+'],
  ['fuelLevel', '#/water', 'nav.today > water.title | money.record > water.count', 'fuel_log+'],
  ['otherWater', '#/water', 'nav.today > water.title | money.record > water.otherUse', 'fuel_log+'],
  ['staff', '#/staff', 'nav.today > staff.title', 'attendance'],
  ['task', '#/tasks', 'nav.today > tasks.title | tasks.new', 'work_tasks+'],
  ['taskReview', '#/tasks', 'nav.today > tasks.title | tasks.toReview', 'work_tasks~'],
  ['pay', '#/staff', 'nav.today > staff.title | staff.pay', 'payments+'],
  ['machines', '#/machines', 'nav.today > today.farmWork > machines.title', 'machines'],
  ['machineNew', '#/machines', 'nav.today > today.farmWork > machines.title | machines.new', 'machines+'],
  ['machineBreakdown', '#/machines', 'nav.today > today.farmWork > machines.title | machines.do.breakdown', 'machine_events+'],
  ['machineRepair', '#/machines', 'nav.today > today.farmWork > machines.title | machines.do.repaired', 'machine_events+'],
  ['machineService', '#/machines', 'nav.today > today.farmWork > machines.title | machines.do.service', 'machine_events+'],
  ['machineRun', '#/machines', 'nav.today > today.farmWork > machines.title | machines.do.run', 'machine_events+'],
  ['machineLost', '#/machines', 'nav.today > today.farmWork > machines.title | machines.do.lost', 'machine_events+'],
  ['machineSold', '#/machines', 'nav.today > today.farmWork > machines.title | machines.do.sold_off', 'machines~'],
  ['machineSee', '#/control', 'nav.today > board.open > control.screen | machines.toSee', 'feed_bags~ @livestock'],

  // Livestock
  ['newBatch', '#/animals', 'nav.animals | herd.add > herd.newBatch', 'batches+'],
  ['newAnimal', '#/animals', 'nav.animals | herd.add > herd.newAnimal', 'animals+'],
  ['findNumber', '#/animals', 'nav.animals | herd.findShort', 'batches'],
  ['scan', '#/animals', 'nav.animals | qr.scanShort', 'animals'],
  ['labels', '#/labels', 'nav.animals > tools.labels', 'animals'],
  ['death', '#/animals', 'nav.animals > find.step.herd | herd.addEvent > enum.death', 'livestock_events+'],
  ['illness', '#/animals', 'nav.animals > find.step.herd | herd.addEvent > enum.illness', 'livestock_events+'],
  ['vaccine', '#/animals', 'nav.animals > find.step.herd | herd.addEvent > enum.vaccine', 'livestock_events+'],
  ['deworming', '#/animals', 'nav.animals > find.step.herd | herd.addEvent > enum.deworming', 'livestock_events+'],
  ['care', '#/animals', 'nav.animals > find.step.herd | herd.addEvent > enum.care', 'livestock_events+'],
  ['weighing', '#/animals', 'nav.animals > find.step.herd | herd.weighNow', 'livestock_events+'],
  ['birth', '#/animals', 'nav.animals > find.step.herd | herd.addEvent > enum.birth', 'livestock_events+'],
  ['purchase', '#/animals', 'nav.animals > find.step.herd | herd.addEvent > enum.purchase', 'livestock_events+'],
  ['headcount', '#/animals', 'nav.animals > find.step.herd | herd.addEvent > enum.headcount', 'livestock_events+'],
  ['consumed', '#/animals', 'nav.animals > find.step.herd | herd.addEvent > enum.consumed_or_given', 'livestock_events+'],
  ['culling', '#/animals', 'nav.animals > find.step.herd | herd.addEvent > enum.culling', 'livestock_events+'],
  ['move', '#/animals', 'nav.animals > find.step.herd | move.button', 'batch_moves+'],
  ['sellHerd', '#/animals', 'nav.animals > find.step.herd | money.sell', 'sales+'],
  ['eggs', '#/animals', 'nav.animals > find.step.herd | eggs.add', 'egg_collections+ @layers'],
  ['controlWeighing', '#/animals', 'nav.animals > find.step.herd | control.add', 'control_weighings+'],
  ['deleteHerd', '#/animals', 'nav.animals > find.step.herd | herd.deleteBatch', 'batches-'],
  ['mating', '#/animals', 'nav.animals | herd.add > breeding.new', 'matings+ animals'],
  ['couple', '#/breeding', 'nav.animals > breeding.title | breeding.check', 'couple_checks+'],
  ['brood', '#/broods', 'nav.animals > brood.title | brood.new', 'broods+'],
  ['hatch', '#/broods', 'nav.animals > brood.title > find.step.brood | brood.hatch', 'broods~'],
  ['sitesView', '#/sites', 'nav.animals > tools.sites', 'plots'],
  ['vet', '#/vet', 'nav.animals > tools.vet | vet.new', 'vet_visits+'],
  ['healthRegister', '#/health', 'nav.animals > health.tool', 'livestock_events'],
  ['herdRegister', '#/register/herd', 'nav.animals > herdReg.tool', 'livestock_events'],
  ['pharmacyRegister', '#/register/pharmacy', 'nav.animals > pharma.tool', 'stock_movements'],

  // Crops
  ['newCycle', '#/crops', 'nav.crops | money.record > crops.newCycle', 'crop_cycles+ @crops'],
  ['crops', '#/crops', 'nav.crops', 'crop_cycles @crops'],
  ['soilTest', '#/crops', 'nav.crops | money.record > soil.new', 'soil_tests+ @crops'],

  // Stock
  ['stockIn', '#/stock', 'nav.stock | stock.add > stock.type.entry', 'stock_movements+'],
  ['stockOut', '#/stock', 'nav.stock | stock.add > stock.type.exit', 'stock_movements+'],
  ['stockLoss', '#/stock', 'nav.stock | stock.add > stock.type.loss', 'stock_movements+'],
  ['stockGiven', '#/stock', 'nav.stock | stock.add > stock.type.consumed_or_given', 'stock_movements+'],
  ['stockCount', '#/stock', 'nav.stock | stock.add > stock.type.count', 'stock_movements+'],
  ['stockStart', '#/stock', 'nav.stock | stock.add > stock.type.opening_inventory', 'stock_movements+'],
  ['feedMade', '#/stock', 'nav.stock | stock.add > made.new', 'feed_batches_made+'],
  ['grind', '#/stock', 'nav.stock | stock.add > grind.new', 'feed_batches_made+'],
  ['trip', '#/stock', 'nav.stock > find.step.item | trip.newButton', 'town_trips+'],
  ['marketPrice', '#/stock', 'nav.stock > find.step.item | prices.noteMarket', 'market_prices+'],
  ['refPrice', '#/stock', 'nav.stock > find.step.item | prices.setNew', 'item_prices+'],

  // Money
  ['sale', '#/money', '@money | money.record > money.tile.sale', 'sales+'],
  ['repayment', '#/money', '@money | money.record > money.tile.repayment', 'repayments+'],
  ['expense', '#/money', '@money | money.record > money.tile.out', 'cash_entries+'],
  ['income', '#/money', '@money | money.record > money.tile.in', 'cash_entries+'],
  ['ownerPaid', '#/money', '@money | money.record > money.tile.owner', 'owner_expenses+'],
  ['charge', '#/money', '@money | money.record > money.tile.charge', 'fixed_charges+'],
  ['investment', '#/money', '@money | money.record > money.tile.investment', 'investments+'],
  ['credits', '#/money', '@money', 'sales'],
  ['receipt', '#/money', '@money > find.step.sale | money.receiptMake', 'sales+'],
  ['charges', '#/charges/{farm}', '@money > money.chargesCard', 'fixed_charges @owner'],
  ['monthReport', '#/accounts/{farm}', '@money > money.report', '@owner'],
  ['advances', '#/advances/{farm}', '@money > adv.owedShort', '@owner'],

  // Account
  ['language', '#/me', 'nav.account | account.language', ''],
  ['secret', '#/me', 'nav.account | find.step.secret', ''],
  ['syncNow', '#/me', 'nav.account | sync.now', ''],
  ['signOut', '#/me', 'nav.account | account.signOut', ''],
  ['space', '#/me', 'nav.account | account.clearDownloaded', ''],
  ['reports', '#/reports', 'nav.account > reports.title', 'correction_requests'],
  ['reportError', '', 'find.step.record | reports.report', 'correction_requests+'],
  ['people', '#/me', 'nav.account | people.manage', '@manage'],
  ['farms', '#/farms', 'nav.account > account.farms', ''],
  ['newFarm', '#/farms', 'nav.account > account.farms | farms.new', '@admin'],

  // A farm's settings
  ['farmName', '#/settings/{farm}', 'nav.account > account.farmSettings | settings.section.general', 'farms~'],
  ['gps', '#/settings/{farm}', 'nav.account > account.farmSettings | settings.section.weather', 'farms~'],
  ['seasons', '#/settings/{farm}', 'nav.account > account.farmSettings | settings.section.cropAdvice', 'farms~'],
  ['waterSettings', '#/settings/{farm}', 'nav.account > account.farmSettings | settings.section.water', 'farms~'],
  ['generator', '#/settings/{farm}', 'nav.account > account.farmSettings | settings.section.generator', 'farms~'],
  ['alerts', '#/settings/{farm}', 'nav.account > account.farmSettings | settings.section.alerts', 'farms~'],
  ['reportTo', '#/settings/{farm}', 'nav.account > account.farmSettings | settings.section.report', 'farms~'],
  ['modules', '#/settings/{farm}', 'nav.account > account.farmSettings | settings.section.modules', 'farms~'],
  ['roiSettings', '#/settings/{farm}', 'nav.account > account.farmSettings | settings.section.roi', 'farms~'],
  ['deleteFarm', '#/settings/{farm}', 'nav.account > account.farmSettings | farms.delete', 'farms- @admin'],
  ['site', '#/settings/{farm}/plots', 'nav.account > account.farmSettings > table.plots | settings.new.sites', 'farms~ sites+'],
  ['housing', '#/settings/{farm}/plots', 'nav.account > account.farmSettings > table.plots | find.step.addInSite', 'farms~ plots+'],
  ['species', '#/settings/{farm}/species', 'nav.account > account.farmSettings > table.species | settings.add', 'farms~ species+'],
  ['rations', '#/settings/{farm}/rations', 'nav.account > account.farmSettings > table.rations | settings.add', 'farms~ rations+'],
  ['formulas', '#/settings/{farm}/feed_formulas', 'nav.account > account.farmSettings > table.feed_formulas | settings.add', 'farms~ feed_formulas+'],
  ['healthPlan', '#/settings/{farm}/health_plan', 'nav.account > account.farmSettings > table.health_plan | settings.add', 'farms~ health_plan+'],
  ['items', '#/settings/{farm}/items', 'nav.account > account.farmSettings > table.items | settings.add', 'farms~ items+'],
  ['units', '#/settings/{farm}/units', 'nav.account > account.farmSettings > table.units | settings.add', 'farms~ units+'],
  ['accounts', '#/settings/{farm}/money_accounts', 'nav.account > account.farmSettings > table.money_accounts | settings.add', 'farms~ money_accounts+'],
  ['categories', '#/settings/{farm}/categories', 'nav.account > account.farmSettings > table.categories | settings.add', 'farms~ categories+'],
  ['customer', '#/settings/{farm}/customers', 'nav.account > account.farmSettings > table.customers | settings.add', 'farms~ customers+'],
  ['supplier', '#/settings/{farm}/suppliers', 'nav.account > account.farmSettings > table.suppliers | settings.add', 'farms~ suppliers+'],
  ['worker', '#/settings/{farm}/workers', 'nav.account > account.farmSettings > table.workers | settings.add', 'farms~ workers+'],
  ['cropCatalog', '#/settings/{farm}/crops', 'nav.account > account.farmSettings > table.crops | settings.add', 'farms~ crops+'],
  ['diseases', '#/settings/{farm}/diseases', 'nav.account > account.farmSettings > table.diseases | settings.add', 'farms~ diseases+'],
  ['colours', '#/settings/{farm}/collar_colours', 'nav.account > account.farmSettings > table.collar_colours | settings.add', 'farms~ collar_colours+'],
];

// The text keys a path uses ('@money' is the Money tab's name).
export const pathKeys = (path) =>
  path
    .split(/[|>]/)
    .map((s) => s.trim())
    .filter(Boolean);

// Every action under the Livestock tab is for farms with animals.
export const ENTRIES = LIST.map(([id, screen, path, need = '']) => [id, screen, path, path.startsWith('nav.animals') && !need.includes('@livestock') ? `${need} @livestock`.trim() : need]);
