// Statistiques « ce que font les joueurs » : items les plus achetés par héros et par tranche de
// minute de jeu, sur les 7 derniers jours. Non critique : en cas d'échec, l'ancienne version reste.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GAME = join(ROOT, 'data', 'game.json');
const OUT = join(ROOT, 'data', 'popular.json');
const API = 'https://api.deadlock-api.com';
const WINDOWS = [[0, 150], [150, 420], [420, 720], [720, 1200], [1200, 1800], [1800, 3600]];
const MIN_MATCHES = 150; // en dessous, le taux de victoire n'est pas fiable

async function get(path) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(API + path, { headers: { 'user-agent': 'deadlock-theorycraft-updater' }, signal: AbortSignal.timeout(120000) });
      if (r.ok) return await r.json();
      throw new Error('HTTP ' + r.status);
    } catch (e) {
      if (i === 2) throw e;
      await new Promise((res) => setTimeout(res, 3000 * (i + 1)));
    }
  }
}

// Victoires corrigées selon la situation au moment de l'achat (inspiré du « Win Probability Added »,
// Statlocker / buildlocker.gg) : pour chaque achat, on regarde l'écart d'âmes entre les deux équipes au
// dernier relevé avant l'achat, et la probabilité de gagner des équipes dans cette situation à ce moment
// (mesurée sur les mêmes parties). Valeur d'un item = victoires réelles − victoires attendues.
// Ça retire le biais « on achète cet item quand on gagne déjà » (ou quand on perd).
// Données : /v1/sql de deadlock-api (table match_player), par tranches de 6 h (une requête plus longue
// dépasse le délai du serveur).
const SQL = (from, to, ids) => `
WITH p AS (
  SELECT match_id, team, hero_id, (team = winning_team)::INT AS win,
         "stats.time_stamp_s" AS ts, "stats.net_worth" AS nw, "items.game_time_s" AS it, "items.item_id" AS ii
  FROM match_player
  WHERE start_time >= to_timestamp(${from}) AND start_time < to_timestamp(${to})
    AND game_mode = 'Normal' AND match_mode IN ('Ranked','Unranked')
),
snap AS (SELECT match_id, team, win, UNNEST(ts) AS t, UNNEST(nw) AS nw FROM p),
tn AS (SELECT match_id, team, any_value(win) AS win, t, sum(nw) AS nw FROM snap GROUP BY ALL),
gap AS (SELECT a.match_id, a.team, a.win, a.t, a.nw - b.nw AS g FROM tn a JOIN tn b ON a.match_id = b.match_id AND a.t = b.t AND a.team <> b.team),
base AS (SELECT t, greatest(-12, least(12, round(g / 1500)))::INT AS gb, avg(win) AS pw FROM gap GROUP BY ALL),
buy AS (SELECT match_id, team, hero_id, win, UNNEST(it) AS bt, UNNEST(ii) AS item FROM p),
buy2 AS (SELECT * FROM buy WHERE item IN (${ids}) AND bt > 0 AND bt < 3600),
st AS (
  SELECT b.match_id, b.team, b.hero_id, b.win, b.bt, b.item, max(g.t) AS t0
  FROM buy2 b LEFT JOIN gap g ON g.match_id = b.match_id AND g.team = b.team AND g.t <= b.bt
  GROUP BY ALL
),
ex AS (
  SELECT s.hero_id, s.item, s.win, s.bt,
         CASE WHEN s.t0 IS NULL THEN 0.5 ELSE coalesce(bs.pw, 0.5) END AS pexp
  FROM st s
  LEFT JOIN gap g ON g.match_id = s.match_id AND g.team = s.team AND g.t = s.t0
  LEFT JOIN base bs ON bs.t = s.t0 AND bs.gb = greatest(-12, least(12, round(coalesce(g.g, 0) / 1500)))::INT
)
SELECT hero_id AS h, item AS i,
       CASE ${WINDOWS.map(([, b], k) => `WHEN bt < ${b} THEN ${k}`).join(' ')} ELSE ${WINDOWS.length - 1} END AS w,
       count(*) AS n, sum(win - pexp) AS s
FROM ex GROUP BY ALL`;

async function sql(query) {
  const r = await fetch(API + '/v1/sql?query=' + encodeURIComponent(query), { headers: { 'user-agent': 'deadlock-theorycraft-updater' }, signal: AbortSignal.timeout(90000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

async function adjustedStats(windows) {
  const ids = [...itemIds].join(',');
  const now = Math.floor(Date.now() / 1000);
  const acc = new Map(); // "w|h|i" → [n, somme(victoire − attendu)]
  let ok = 0, chunks = 0;
  for (let t = now - 7 * 86400; t < now; t += 6 * 3600) {
    chunks++;
    let rows = null;
    for (let k = 0; k < 2 && !rows; k++) rows = await sql(SQL(t, Math.min(now, t + 6 * 3600), ids)).catch(() => null);
    if (!rows) { console.log(`  tranche ${chunks} : échec`); continue; }
    ok++;
    for (const r of rows) {
      const key = `${r.w}|${r.h}|${r.i}`;
      const e = acc.get(key) || [0, 0];
      e[0] += r.n; e[1] += r.s;
      acc.set(key, e);
    }
  }
  if (ok < chunks / 2) throw new Error(`${ok}/${chunks} tranches seulement`);
  const per = new Map(); // "w|h" → { n, s, items }
  for (const [key, [n, sum]] of acc) {
    const [w, h, i] = key.split('|');
    const e = per.get(`${w}|${h}`) || { n: 0, s: 0, items: [] };
    e.n += n; e.s += sum;
    if (n >= MIN_MATCHES) e.items.push([+i, n, +(sum / n).toFixed(4)]);
    per.set(`${w}|${h}`, e);
  }
  for (const [key, e] of per) {
    const [w, h] = key.split('|');
    const hw = windows[+w]?.heroes[h];
    if (hw) hw.adj = { base: +(e.s / e.n).toFixed(4), n: e.n, items: e.items };
  }
  console.log(`Victoires corrigées : ${ok}/${chunks} tranches de 6 h.`);
  return true;
}

const game = JSON.parse(readFileSync(GAME, 'utf8'));
const itemIds = new Set(game.items.map((i) => i.id));
const from = Math.floor(Date.now() / 1000) - 7 * 86400;
const windows = [];
console.log('Achats par tranche de minute…');
try {
  for (const [a, b] of WINDOWS) {
    const rows = await get(`/v1/analytics/item-stats?bucket=hero&min_unix_timestamp=${from}&min_bought_at_s=${a}&max_bought_at_s=${b}`);
    const byHero = {};
    for (const r of rows) {
      if (!itemIds.has(r.item_id)) continue;
      (byHero[r.bucket] ||= []).push(r);
    }
    const heroes = {};
    for (const [hero, list] of Object.entries(byHero)) {
      const total = list.reduce((s, r) => s + r.matches, 0);
      const wins = list.reduce((s, r) => s + r.wins, 0);
      const losses = list.reduce((s, r) => s + r.losses, 0);
      // base = taux de victoire moyen des achats de ce héros dans cette tranche (référence pour comparer)
      heroes[hero] = {
        base: +(wins / Math.max(1, wins + losses)).toFixed(4),
        n: total,
        items: list
          .filter((r) => r.matches >= MIN_MATCHES)
          .sort((x, y) => y.matches - x.matches)
          .map((r) => [r.item_id, r.matches, +(r.wins / Math.max(1, r.wins + r.losses)).toFixed(4), +(r.sold / Math.max(1, r.matches)).toFixed(3)]),
      };
    }
    windows.push({ from: a, to: b, heroes });
  }
  console.log('Victoires corrigées (28 tranches de 6 h)…');
  const adjusted = await adjustedStats(windows).catch((e) => { console.error('Victoires corrigées non calculées : ' + (e?.message || e)); return false; });
  writeFileSync(OUT, JSON.stringify({ fetched_at: new Date().toISOString(), days: 7, format: 2, adjusted, windows }));
  console.log(`Statistiques joueurs mises à jour (${windows.length} tranches).`);
} catch (e) {
  console.error('Statistiques joueurs non mises à jour : ' + (e?.message || e));
  process.exit(0);
}
