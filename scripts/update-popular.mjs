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
      const r = await fetch(API + path, { headers: { 'user-agent': 'deadlock-theorycraft-updater' } });
      if (r.ok) return await r.json();
      throw new Error('HTTP ' + r.status);
    } catch (e) {
      if (i === 2) throw e;
      await new Promise((res) => setTimeout(res, 3000 * (i + 1)));
    }
  }
}

const game = JSON.parse(readFileSync(GAME, 'utf8'));
const itemIds = new Set(game.items.map((i) => i.id));
const from = Math.floor(Date.now() / 1000) - 7 * 86400;
const windows = [];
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
  writeFileSync(OUT, JSON.stringify({ fetched_at: new Date().toISOString(), days: 7, format: 2, windows }));
  console.log(`Statistiques joueurs mises à jour (${windows.length} tranches).`);
} catch (e) {
  console.error('Statistiques joueurs non mises à jour : ' + (e?.message || e));
  process.exit(0);
}
