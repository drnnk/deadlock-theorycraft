// Télécharge les données du jeu depuis api.deadlock-api.com, les réduit à ce dont l'outil a besoin
// et écrit data/game.json. En cas d'échec ou de données suspectes : code de sortie 1, l'ancien
// fichier n'est PAS écrasé.
//
//   node scripts/update-data.mjs            → met à jour si la version du jeu a changé
//   node scripts/update-data.mjs --force    → met à jour dans tous les cas
//   node scripts/update-data.mjs --check    → affiche seulement la version distante
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'game.json');
const API = 'https://api.deadlock-api.com';
const args = new Set(process.argv.slice(2));

async function get(path, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(API + path, { headers: { 'user-agent': 'deadlock-theorycraft-updater' } });
      if (!r.ok) throw new Error(`${path} → HTTP ${r.status}`);
      return await r.json();
    } catch (e) {
      last = e;
      await new Promise((res) => setTimeout(res, 2000 * 2 ** i));
    }
  }
  throw last;
}

const num = (v) => {
  if (v === null || v === undefined) return null;
  const n = parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
};
// "1.5m" → mètres ; les autres suffixes (s, %) sont ignorés.
const isMeters = (v) => typeof v === 'string' && /m$/.test(v.trim());

function slimProps(props) {
  const out = {};
  for (const [k, p] of Object.entries(props || {})) {
    const v = num(p.value);
    if (v === null) continue;
    const sf = p.scale_function || {};
    const o = { v };
    if (isMeters(p.value)) o.m = 1;
    if (p.postfix === '%') o.pct = 1;
    if (p.tooltip_section) o.sec = p.tooltip_section;
    if (p.provided_property_type) o.t = p.provided_property_type.replace('MODIFIER_VALUE_', '');
    if (sf.specific_stat_scale_type) o.st = sf.specific_stat_scale_type;
    if (sf.stat_scale) o.ss = sf.stat_scale;
    if (p.label) o.l = p.label;
    if (p.css_class) o.c = p.css_class;
    out[k] = o;
  }
  return out;
}

const stripHtml = (s) => (s || '').replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

function passiveText(item) {
  const desc = typeof item.description === 'object' && item.description ? item.description.desc : null;
  const fromDesc = desc ? [{ type: 'desc', text: stripHtml(desc) }] : [];
  return fromDesc.concat((item.tooltip_sections || [])
    .filter((s) => s.section_type === 'passive' || s.section_type === 'active')
    .map((s) => ({ type: s.section_type, text: stripHtml((s.section_attributes || []).map((a) => a.loc_string || '').join(' ')) }))
    .filter((s) => s.text));
}

function slimWeapon(w) {
  const wi = w.weapon_info || {};
  const keep = ['bullet_damage', 'bullets', 'burst_shot_count', 'intra_burst_cycle_time', 'cycle_time', 'clip_size',
    'reload_duration', 'reload_single', 'crit_bonus_start', 'crit_bonus_end', 'crit_bonus_start_range', 'crit_bonus_end_range',
    'damage_falloff_start_range', 'damage_falloff_end_range', 'damage_falloff_start_scale', 'damage_falloff_end_scale',
    'damage_falloff_bias', 'bullet_speed', 'range',
    // Valeurs calculées par l'API : servent de tests de référence au moteur.
    'shots_per_second', 'damage_per_second', 'damage_per_second_with_reload', 'damage_per_magazine'];
  const o = {};
  for (const k of keep) if (wi[k] !== undefined) o[k] = wi[k];
  return o;
}

function slimAbility(a) {
  return {
    cls: a.class_name,
    name: a.name,
    img: a.image_webp || a.image || null,
    type: a.ability_type || null,
    props: slimProps(a.properties),
    upgrades: (a.upgrades || []).map((u) => (u.property_upgrades || []).map((p) => ({ name: p.name, bonus: num(p.bonus), kind: p.upgrade_type || null }))),
    desc: stripHtml((a.tooltip_details?.info_sections || []).map((s) => s.loc_string || '').join(' ')).slice(0, 1500),
  };
}

async function main() {
  const steam = await get('/v1/assets/steam-info');
  const remote = { client_version: steam.client_version, version_date: steam.version_datetime || steam.version_date };
  if (args.has('--check')) { console.log(JSON.stringify(remote)); return; }

  const old = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : null;
  if (old && old.meta.client_version === remote.client_version && !args.has('--force')) {
    console.log(`Déjà à jour (version ${remote.client_version}).`);
    return;
  }

  const [items, heroes, patches] = await Promise.all([get('/v1/assets/items'), get('/v1/assets/heroes'), get('/v2/patches')]);
  const byCls = new Map(items.map((i) => [i.class_name, i]));

  const shop = items.filter((i) => i.type === 'upgrade' && i.shopable);
  const outItems = shop.map((i) => ({
    id: i.id,
    cls: i.class_name,
    name: i.name,
    slot: i.item_slot_type,
    tier: i.item_tier,
    cost: i.cost,
    active: !!i.is_active_item,
    legendary: i.cost >= 9999,
    components: (i.component_items || []).filter((c) => c !== i.class_name),
    img: i.shop_image_webp || i.shop_image || i.image_webp || null,
    props: slimProps(i.properties),
    text: passiveText(i),
  }));

  const playable = heroes.filter((h) => h.player_selectable && !h.disabled && !h.in_development);
  const outHeroes = [];
  for (const h of playable) {
    const w = byCls.get(h.items?.weapon_primary);
    if (!w) throw new Error(`Arme introuvable pour ${h.name}`);
    const abilities = ['signature1', 'signature2', 'signature3', 'signature4']
      .map((s) => byCls.get(h.items?.[s]))
      .filter(Boolean)
      .map(slimAbility);
    const start = {};
    for (const [k, v] of Object.entries(h.starting_stats || {})) start[k] = v.value;
    outHeroes.push({
      id: h.id,
      name: h.name,
      img: h.images?.icon_hero_card_webp || h.images?.icon_image_small_webp || h.images?.icon_hero_card || null,
      weapon: slimWeapon(w),
      start,
      perLevel: h.standard_level_up_upgrades || {},
      levels: Object.entries(h.level_info || {}).map(([lvl, v]) => ({ lvl: +lvl, gold: v.required_gold, std: !!v.use_standard_upgrade, cur: v.bonus_currencies || [] })).sort((a, b) => a.lvl - b.lvl),
      scaling: h.scaling_stats || {},
      abilities,
    });
  }

  const bonusSets = new Set(playable.map((h) => JSON.stringify(h.cost_bonuses)));
  const latest = (Array.isArray(patches) ? patches : []).slice().sort((a, b) => (b.pub_date || '').localeCompare(a.pub_date || ''))[0];

  const out = {
    meta: {
      client_version: remote.client_version,
      version_date: remote.version_date,
      fetched_at: new Date().toISOString(),
      source: API,
      patch: latest ? { title: (latest.title || '').trim(), date: latest.pub_date, link: latest.link } : null,
      cost_bonuses_vary_by_hero: bonusSets.size > 1,
    },
    costBonuses: playable[0].cost_bonuses,
    heroes: outHeroes.sort((a, b) => a.name.localeCompare(b.name)),
    items: outItems.sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name)),
  };

  // Garde-fous : on refuse d'écraser de bonnes données par des données suspectes.
  const buyable = out.items.filter((i) => !i.legendary).length;
  const problems = [];
  if (out.heroes.length < 30) problems.push(`seulement ${out.heroes.length} héros`);
  if (buyable < 120) problems.push(`seulement ${buyable} items achetables`);
  if (!out.costBonuses?.weapon?.length) problems.push('bonus d\'investissement absents');
  for (const h of out.heroes) if (!(h.weapon.bullet_damage > 0) || !(h.weapon.cycle_time > 0)) problems.push(`arme invalide : ${h.name}`);
  if (old) {
    const before = old.items.filter((i) => !i.legendary).length;
    if (Math.abs(buyable - before) > before * 0.25) problems.push(`nombre d'items passé de ${before} à ${buyable}`);
  }
  if (problems.length) {
    console.error('Données refusées : ' + problems.join(' ; '));
    process.exit(1);
  }

  writeFileSync(OUT, JSON.stringify(out));
  console.log(`Données écrites : version ${out.meta.client_version}, ${out.heroes.length} héros, ${buyable} items.`);
  if (process.env.GITHUB_OUTPUT) {
    writeFileSync(process.env.GITHUB_OUTPUT, `updated=true\nversion=${out.meta.client_version}\npatch_title=${out.meta.patch?.title || ''}\npatch_link=${out.meta.patch?.link || ''}\n`, { flag: 'a' });
  }
}

main().catch((e) => {
  console.error('Échec de la mise à jour : ' + (e?.message || e));
  process.exit(1);
});
