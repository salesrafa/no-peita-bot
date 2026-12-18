/**
 * Shared constants and helpers.
 * (In Apps Script all .gs files share a single global scope, so these names
 *  are available from any file.)
 */

// Spreadsheet tab names — single source of truth (avoids magic strings).
// Values stay in pt-BR because they are the real tab names in the spreadsheet.
const SHEETS = {
  USERS: "usuarios",
  WORKOUTS: "treinos",
  WORKOUTS_AB: "treinos-AB",
  TICKETS: "tickets",
  CHAMPIONS: "campeoes",
  GOALS: "metas",
  FULL_MOON: "lua_cheia",
  MESSAGES: "mensagens",
  MATCHES: "jogos",
  PREDICTIONS: "palpites",
};

// Column indexes (0-based) of the main sheets — documents the schema.
const WORKOUT_COL = { UUID: 0, NAME: 1, DATE: 2, MSG_ID: 3 };
const USER_COL = { ID: 0, NAME: 1, DATE: 2, ROLE: 3, NUMBER: 4, UUID: 5, GOAL: 6 };
// World Cup pool ("bolão"): one row per match in "jogos", one per prediction in
// "palpites". Goals/points/trained columns are filled when the result is graded.
const MATCH_COL = { ID: 0, PHASE: 1, HOME: 2, AWAY: 3, DATE: 4, TIME: 5, HOME_GOALS: 6, AWAY_GOALS: 7, STATUS: 8 };
const PREDICTION_COL = { UUID: 0, MATCH_ID: 1, HOME_GOALS: 2, AWAY_GOALS: 3, CREATED_AT: 4, BASE_POINTS: 5, TRAINED: 6, FINAL_POINTS: 7 };

// Reused user-facing message (kept in pt-BR — shown to the user).
const MSG_NOT_REGISTERED = "🚫 Você ainda não está cadastrado. Use: /cadastro Seu Nome";
const MSG_DISABLED_COMMAND = "🚫 Esse comando foi desativado.";

// Commands whose access was removed: doPost answers MSG_DISABLED_COMMAND
// instead of calling their handler. The handlers stay in the code; to turn a
// command back on, take it out of this list and add it back to handleHelp.
const DISABLED_COMMANDS = [
  '/anografico',
  // Bolão da Copa
  '/jogos',
  '/palpite',
  '/meuspalpites',
  '/bolao',
  '/bolao-regras',
  '/resultado',
  '/sincronizar',
  '/reapurar',
  '/importarjogos',
];

// True if the user (object from getUserByIdentifier) has the admin role.
function isAdmin(user) {
  return !!user && String(user.role || "").toLowerCase() === "admin";
}

// ---------------------------------------------------------------------------
// Perf instrumentation (diagnostic, no behavior change). Each Apps Script
// execution starts with fresh globals, so PERF is per-request: doPost resets it
// and logs it once at the end via logPerf. Used to find out whether doPost is
// slow because the sheets are big (time grows with row count) or because the
// same sheet is read too many times per request (high call counts).
// ---------------------------------------------------------------------------
const PERF = { calls: {}, rows: {}, ms: {} };

function perfReset() {
  PERF.calls = {};
  PERF.rows = {};
  PERF.ms = {};
}

// Records one spreadsheet operation: how many times it ran in this request,
// the sheet's row count and the milliseconds it took.
function perfRecord(label, rowCount, ms) {
  PERF.calls[label] = (PERF.calls[label] || 0) + 1;
  PERF.rows[label] = rowCount;
  PERF.ms[label] = (PERF.ms[label] || 0) + ms;
}

// One JSON line per request — visible in Apps Script > Execuções (open a row).
function logPerf(command, stages) {
  console.log(JSON.stringify({
    perf: true,
    cmd: command,
    stages: stages,
    calls: PERF.calls,
    rows: PERF.rows,
    ms: PERF.ms,
  }));
}
