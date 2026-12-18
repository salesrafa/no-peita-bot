// /retro — the year in review, Spotify Wrapped style (computation and texts in
// core/retro.js).
//
//   /retro              your retro of last year
//   /retro grupo        the group's retro of last year
//   /retro AAAA         a specific year (also with "grupo")
//
// Computed on demand: it reads each sheet once (same cost as /rankingano), so
// it always reflects late /retroativo entries and /apagar.

// The first year with only daily workouts: earlier years mix in the pre-bot
// monthly totals ("treinos-AB"), which have no dates to build a retro from.
const RETRO_FIRST_YEAR = 2026;

function handleRetro(e) {
  const args = (e.parameter.Body || "").trim().toLowerCase().split(/\s+/).slice(1);
  const forGroup = args.indexOf("grupo") !== -1;
  const yearArg = args.filter(a => /^\d{4}$/.test(a))[0];
  const now = new Date();
  // Last year by default; before the first retro is out, the current one (so
  // in December the command answers with a teaser, or a preview for admins).
  const year = yearArg
    ? parseInt(yearArg, 10)
    : Math.max(now.getFullYear() - 1, Math.min(now.getFullYear(), RETRO_FIRST_YEAR));

  if (year < RETRO_FIRST_YEAR) {
    return `📦 A Retro começou em ${RETRO_FIRST_YEAR}. Pra ${year}, use /wrapped ${year}.`;
  }
  if (year > now.getFullYear()) {
    return `🔮 ${year} ainda nem começou!`;
  }

  const user = getUserByIdentifier(e.parameter.From || "");
  if (!forGroup && !user) {
    return MSG_NOT_REGISTERED;
  }

  // Before the year is over only admins see it (a preview, to test it in prod).
  const finished = now >= new Date(year + 1, 0, 1);
  if (!finished && !isAdmin(user)) {
    return `🎁 A Retro ${year} sai em janeiro de ${year + 1}! Até lá, bora treinar 💪`;
  }
  const preview = !finished;

  const retro = buildRetro(year, now);

  if (forGroup) {
    return formatRetroGroup(retro.group, year, preview);
  }

  const person = retro.people[user.uuid || user.whatsappId];
  if (!person) {
    return `🎁 *Retro ${year} — ${user.name}*\n\n` +
      `Não achei treinos seus em ${year}. Bora fazer de ${year + 1} o seu ano? 💪\n` +
      `👥 A retro do grupo: /retro grupo`;
  }
  return formatRetroPerson(person, year, preview);
}

// Reads the sheets once and computes everybody's retro for the year (up to
// `now` when the year is still going).
function buildRetro(year, now) {
  const data = loadRankingData();
  const yearEnd = new Date(year, 11, 31, 23, 59, 59, 999);
  const until = now < yearEnd ? now : yearEnd;

  // Rivals come from the finished months only, like the medals.
  const monthlyRankings = [];
  for (let month = 0; month < 12; month++) {
    const start = new Date(year, month, 1, 0, 0, 0, 0);
    const end = new Date(year, month + 1, 0, 23, 59, 59, 999);
    if (end >= now) continue;
    monthlyRankings.push({ month: month, ranking: generateRankingForPeriod(start, end, null, data) });
  }

  const annualRanking = generateRankingForPeriod(new Date(year, 0, 1), until, null, data);

  const goalRows = readGoalRows();
  const goals = {};
  annualRanking.forEach(r => {
    const goal = pickAnnualGoal(goalRows, r.uuid, year);
    if (goal) goals[r.uuid] = goal.value;
  });

  return computeRetro(data.workouts, {
    year: year,
    until: until,
    names: data.uuidToName,
    monthlyRankings: monthlyRankings,
    annualRanking: annualRanking,
    goals: goals,
    defaultGoal: DEFAULT_ANNUAL_GOAL,
  });
}
