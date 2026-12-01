// Scheduled jobs. Sunday 19:00 Africa/Lome (UTC+0): the weekly owner report.
//
// For now this builds a stub report per farm and logs it. The report content comes
// with the business logic; sending needs an e-mail provider, chosen with the owner,
// whose API key will be a Worker secret (never in a file).

// Monday (YYYY-MM-DD) of the week containing `now`, in Africa/Lome (UTC+0).
export function weekStart(now) {
  const d = new Date(now);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - day);
  return d.toISOString().slice(0, 10);
}

export async function buildWeeklyReport(env, farm, now) {
  return { farm_id: farm.id, farm: farm.name, week: weekStart(now), text: `${farm.name}: weekly report (content to come)` };
}

export async function weeklyReports(env, now = Date.now()) {
  const { results: farms } = await env.DB.prepare('SELECT id, name FROM farms WHERE deleted = 0 AND is_template = 0 ORDER BY name').all();
  const reports = [];
  for (const farm of farms) {
    // One farm failing must not stop the others.
    try {
      const report = await buildWeeklyReport(env, farm, now);
      reports.push(report);
      console.log('weekly report', report.farm_id, report.week);
    } catch (err) {
      console.error('weekly report failed', farm.id, err);
    }
  }
  return reports;
}
