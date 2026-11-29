/* Moteur de calcul Deadlock Theorycraft.
 * Aucune dépendance. Utilisable dans le navigateur (window.DTEngine) et dans Node (require).
 *
 * Conventions :
 *  - toutes les distances en mètres ; 1 m = 39.37 unités moteur (À VÉRIFIER en sandbox) ;
 *  - les pourcentages des données sont en « points » (8 = 8 %) ; en interne on travaille en fractions ;
 *  - « valeur moyenne » : un effet conditionnel compte pour (bonus × fraction du combat où il est actif).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DTEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const UNITS_PER_M = 39.37;
  // Délai fixe ajouté à chaque rechargement par l'API deadlock-api (0,25 s). Origine inconnue :
  // on le reproduit pour coller à ses chiffres, et il est sur la liste des mesures à faire.
  const RELOAD_EXTRA = 0.25;

  const PRESETS = {
    duel: { label: 'Duel', T: 3 },
    echange: { label: 'Échange', T: 6 },
    teamfight: { label: 'Teamfight', T: 12 },
    long: { label: 'Teamfight long', T: 25 },
  };
  // Réglages automatiques : combat typique de 10 s ; distance selon l'arme (fusil à pompe = surtout de près).
  const AUTO_FIGHT = { label: 'Auto', T: 10 };
  function autoDists(hero) {
    const shotgun = (hero.weapon.bullets || 1) >= 4;
    return shotgun ? [[8, 0.75], [22, 0.25]] : [[8, 0.35], [22, 0.65]];
  }
  const DISTANCES = { proche: { label: 'Proche', m: 8 }, moyenne: { label: 'Moyenne', m: 18 }, loin: { label: 'Loin', m: 32 } };
  // Cibles par défaut : PV et résistances ESTIMÉS (réglables dans l'interface).
  const TARGETS = {
    early: { label: 'Début', souls: 5000, bulletRes: 0, spiritRes: 0 },
    mid: { label: 'Milieu', souls: 20000, bulletRes: 0.15, spiritRes: 0.15 },
    late: { label: 'Fin', souls: 45000, bulletRes: 0.3, spiritRes: 0.3 },
  };
  const DEFAULT_CTX = {
    preset: 'auto', distance: 'auto', target: 'auto', profile: 'auto',
    accuracy: 0.6, headshot: 0.2, // % des balles qui touchent ; % des balles touchées qui sont des tirs à la tête
    hpAbove65: 0.5, hpBelow50: 0.3, enemyAbove50: 0.5, // fractions du combat (valeurs moyennes)
    incomingBullet: 0.5, // part des dégâts reçus qui sont des balles
    abilityHit: 0.8, // part des sorts lancés qui touchent la cible
    soulsPerMin: 900, // valeur par défaut, à régler
    weight: 0.5, // 1 = tout DPS, 0 = tout survie
    maxSlots: 12,
    targetOverride: null, // { hp, bulletRes, spiritRes }
  };

  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const stackMul = (list) => 1 - list.reduce((p, r) => p * (1 - r), 1); // empilement multiplicatif

  // ---------------------------------------------------------------- données
  let G = null;
  const idx = { heroById: new Map(), itemByCls: new Map(), upgradeOf: new Map() };

  function init(game) {
    G = game;
    idx.heroById = new Map(game.heroes.map((h) => [h.id, h]));
    idx.itemByCls = new Map(game.items.map((i) => [i.cls, i]));
    idx.upgradeOf = new Map();
    for (const it of game.items) for (const c of it.components || []) {
      if (!idx.upgradeOf.has(c)) idx.upgradeOf.set(c, []);
      idx.upgradeOf.get(c).push(it.cls);
    }
    return api;
  }

  const P = (item, key) => (item.props[key] ? item.props[key].v : 0);

  // ---------------------------------------------------------------- niveau et bonus d'investissement
  function heroLevel(hero, netWorth) {
    let lvl = 1, std = 0;
    for (const l of hero.levels) {
      if (netWorth >= l.gold) { lvl = l.lvl; if (l.std) std++; }
    }
    return { lvl, std };
  }

  function investBonus(slot, spent) {
    const table = (G.costBonuses && G.costBonuses[slot]) || [];
    let b = 0, next = null;
    for (const t of table) {
      if (spent >= t.gold_threshold) b = t.bonus;
      else { next = t; break; }
    }
    return { bonus: b, next };
  }

  // ---------------------------------------------------------------- stats innées des items
  // Seules les propriétés de la section « innate » sont additionnées automatiquement.
  const INNATE = {
    HEALTH_MAX: 'hp', BASE_HEALTH_PERCENT: 'baseHpPct', HEALTH_MAX_PERCENT: 'maxHpPct',
    WEAPON_DAMAGE_INCREASE: 'weaponPct', FIRE_RATE: 'fireRatePct', AMMO_CLIP_SIZE_PERCENT: 'clipPct',
    TECH_POWER: 'spirit', TECH_POWER_PERCENT: 'spiritPct',
    TECH_RESIST: 'spiritResList', BULLET_ARMOR_DAMAGE_RESIST: 'bulletResList',
    HEALTH_REGEN_PER_SECOND: 'regen', BULLET_LIFESTEAL: 'bulletLs', TECH_LIFESTEAL: 'spiritLs',
    COOLDOWN_REDUCTION_PERCENTAGE: 'cdrList', ULTIMATE_COOLDOWN_REDUCTION_PERCENTAGE: 'ultCdrList',
    BONUS_ABILITY_DURATION_PERCENTAGE: 'durationPct', BONUS_ABILITY_CHARGES: 'bonusCharges',
    TECH_RESIST_REDUCTION: 'spiritShredList', BULLET_AND_MELEE_RESIST_REDUCTION: 'bulletShredList',
    ALL_DAMAGE_MULTIPLIER: 'allDmgPct', MOVEMENT_SPEED_MAX: 'moveSpeed', SPRINT_SPEED_BONUS: 'sprint',
    STAMINA: 'stamina', STATUS_RESISTANCE: 'statusRes', OUT_OF_COMBAT_HEALTH_REGEN: 'oocRegen',
    MELEE_RESIST: 'meleeRes', MELEE_DAMAGE_INCREASE: 'meleePct', BONUS_BULLET_SPEED_PERCENT: 'bulletSpeedPct',
    TECH_RANGE_PERCENT: 'rangePct', WEAPON_DAMAGE_TO_NPC_INCREASE: 'npcWeaponPct', BULLET_RESIST_NON_HERO: 'npcBulletRes',
    HEAL_AMP_CAST_PERCENT: 'healAmpPct', COOLDOWN_BETWEEN_CHARGE_REDUCTION_PERCENTAGE: 'chargeDelayRed',
  };
  const PCT_KEYS = new Set(['baseHpPct', 'maxHpPct', 'weaponPct', 'fireRatePct', 'clipPct', 'spiritPct', 'bulletLs', 'spiritLs',
    'durationPct', 'allDmgPct', 'statusRes', 'meleeRes', 'meleePct', 'bulletSpeedPct', 'rangePct', 'npcWeaponPct', 'npcBulletRes', 'healAmpPct', 'chargeDelayRed']);

  function emptyStats() {
    return {
      hp: 0, baseHpPct: 0, maxHpPct: 0, weaponPct: 0, fireRatePct: 0, clipPct: 0, clipFlat: 0, spirit: 0, spiritPct: 0,
      spiritResList: [], bulletResList: [], regen: 0, bulletLs: 0, spiritLs: 0, cdrList: [], ultCdrList: [],
      durationPct: 0, bonusCharges: 0, chargedSpirit: 0, spiritShredList: [], bulletShredList: [], allDmgPct: 0,
      spiritAmpPct: 0, reloadPct: 0, barrier: 0, moveSpeed: 0, sprint: 0, stamina: 0, statusRes: 0, oocRegen: 0,
      meleeRes: 0, meleePct: 0, bulletSpeedPct: 0, rangePct: 0, npcWeaponPct: 0, npcBulletRes: 0, healAmpPct: 0,
      chargeDelayRed: 0, enemyDmgReduction: 0,
    };
  }

  function addInnate(stats, item) {
    for (const [key, p] of Object.entries(item.props)) {
      if (p.sec !== 'innate' || !p.t) continue;
      let target = INNATE[p.t];
      if (key === 'BonusSpiritForChargedAbilities') target = 'chargedSpirit';
      if (!target) continue;
      const v = PCT_KEYS.has(target) || target.endsWith('List') ? p.v / 100 : p.v;
      if (target.endsWith('List')) stats[target].push(target.includes('Shred') ? Math.abs(v) : v);
      else stats[target] += v;
    }
  }

  // ---------------------------------------------------------------- effets passifs codés à la main
  // Chaque effet : { mods(s, c) → modifie les stats AVANT le calcul des dégâts ;
  //                  extra(s, c, f) → { bullet, spirit, heal, barrier, ehpBonus, notes } APRÈS ;
  //                  note : explication courte ; melee : true si l'effet dépend de la mêlée (non modélisée) }
  // c = contexte (T, distance, …) ; f = résultats du premier passage (balles touchées, dégâts spirit, lancers…).
  const fightFrac = (T, delay) => clamp((T - delay) / T, 0, 1);
  const PROCS = {
    // --- portée
    upgrade_close_range: { note: 'Bonus de dégâts d\'arme si la cible est à moins de 15 m.', mods: (s, c, i) => { s.weaponPct += near(c, P(i, 'CloseRangeBonusDamageRange')) * P(i, 'CloseRangeBonusWeaponPower') / 100; } },
    upgrade_close_quarter_combat: { note: 'Point Blank : bonus d\'arme à moins de 15 m (le ralentissement n\'est pas compté).', mods: (s, c, i) => { s.weaponPct += near(c, P(i, 'CloseRangeBonusDamageRange')) * P(i, 'CloseRangeBonusWeaponPower') / 100; } },
    upgrade_long_range: { note: 'Bonus de dégâts d\'arme au-delà de 15 m.', mods: (s, c, i) => { s.weaponPct += far(c, P(i, 'LongRangeBonusWeaponPowerMinRange')) * P(i, 'LongRangeBonusWeaponPower') / 100; } },
    upgrade_sharpshooter: { note: 'Bonus de dégâts d\'arme au-delà de 15 m.', mods: (s, c, i) => { s.weaponPct += far(c, P(i, 'LongRangeBonusWeaponPowerMinRange')) * P(i, 'LongRangeBonusWeaponPower') / 100; } },
    // --- seuils de vie
    upgrade_regenerating_bullet_shield: { est: true, note: 'Actif quand tu es au-dessus de 65 % de vie (part du combat réglable).', mods: (s, c, i) => { s.weaponPct += c.hpAbove65 * P(i, 'BaseAttackDamagePercent') / 100; s.fireRatePct += c.hpAbove65 * P(i, 'BonusFireRate') / 100; } },
    upgrade_hollow_point_rounds: { est: true, note: 'Au-dessus de 65 % de vie : dégâts d\'arme et réduction d\'armure balles.', mods: (s, c, i) => { s.weaponPct += c.hpAbove65 * P(i, 'BaseAttackDamagePercent') / 100; s.bulletShredList.push(c.hpAbove65 * Math.abs(P(i, 'BulletArmorReduction')) / 100); } },
    upgrade_magic_shield: { est: true, note: 'Au-dessus de 65 % de vie : réduction de temps de recharge (et spirit).', mods: (s, c, i) => { s.cdrList.push(c.hpAbove65 * P(i, 'CooldownReduction') / 100); s.spirit += c.hpAbove65 * (P(i, 'SpiritPower') || P(i, 'TechPower')); } },
    upgrade_pristine_emblem: { est: true, note: 'Bonus d\'arme contre une cible au-dessus de 50 % de vie.', mods: (s, c, i) => { s.weaponPct += c.enemyAbove50 * P(i, 'BaseAttackDamagePercentBonus') / 100; } },
    upgrade_high_velocity_mag: null, // pas de passif
    upgrade_improved_bullet_armor: { est: true, note: 'Sous 50 % de vie : résistance aux balles en plus.', mods: (s, c, i) => { s.bulletResList.push(c.hpBelow50 * P(i, 'BulletResistBelowThreshold') / 100); } },
    upgrade_tech_purge: { est: true, note: 'Sous 50 % de vie : résistance spirit en plus.', mods: (s, c, i) => { s.spiritResList.push(c.hpBelow50 * P(i, 'TechResistBelowThreshold') / 100); } },
    upgrade_fervor: { est: true, note: 'Sous 50 % de vie : cadence de tir en plus pendant 10 s.', mods: (s, c, i) => { s.fireRatePct += Math.min(c.hpBelow50, P(i, 'AbilityDuration') / c.T) * P(i, 'FervorFireRate') / 100; } },
    // --- stats sans condition affichées comme passives
    upgrade_cooldown_reduction: { note: 'Réduction de temps de recharge permanente.', mods: (s, c, i) => { s.cdrList.push(P(i, 'CooldownReduction') / 100); } },
    upgrade_transcendent_cooldown: { note: 'Réduction de temps de recharge des sorts et des items.', mods: (s, c, i) => { s.cdrList.push(P(i, 'CooldownReduction') / 100); s.itemCdr = (s.itemCdr || 0) + P(i, 'ItemCooldownReduction') / 100; } },
    upgrade_imbued_duration_extender: { note: 'Durée des sorts augmentée.', mods: (s, c, i) => { s.durationPct += P(i, 'BonusAbilityDurationPercent') / 100; } },
    upgrade_tech_range: { util: true, note: 'Portée et rayon des sorts (non chiffré en dégâts).', mods: () => {} },
    upgrade_magic_tempo: { note: 'Imprégnation : réduction de temps de recharge sur le sort choisi.', imbue: 'cdr', mods: () => {} },
    upgrade_arcane_extension: { note: 'Imprégnation : durée augmentée sur le sort choisi.', imbue: 'duration', mods: () => {} },
    upgrade_magic_reach: { est: true, note: 'Imprégnation : +20 % de portée et de rayon sur le sort choisi : il touche plus souvent (zone plus grande).', imbue: 'range', mods: () => {} },
    // --- tirs à la tête
    upgrade_headshot_booster: { est: true, note: 'Le prochain tir à la tête inflige des dégâts en plus (recharge 9 s).', extra: (s, c, f, i) => ({ bullet: procCount(c.T, P(i, 'AbilityCooldown'), f.headshotsPerSec) * P(i, 'HeadShotBonusDamage') * f.bulletMult }) },
    upgrade_headhunter: { est: true, note: 'Le prochain tir à la tête : dégâts en plus et soin (recharge 8 s).', extra: (s, c, f, i) => { const n = procCount(c.T, P(i, 'AbilityCooldown'), f.headshotsPerSec); return { bullet: n * P(i, 'HeadShotBonusDamage') * f.bulletMult, heal: n * P(i, 'HealPercentPerHeadshot') / 100 * f.myMaxHp }; } },
    upgrade_headshot_booster2: { est: true, note: 'Tir à la tête : armure balles de la cible réduite pendant 12 s.', mods: (s, c, i, f) => { if (f && f.headshotsPerSec > 0) s.bulletShredList.push(fightFrac(c.T, 1 / f.headshotsPerSec) * Math.abs(P(i, 'BulletResistReduction')) / 100); } },
    upgrade_banshee_slugs: { est: true, note: 'Tir à la tête : armure balles et spirit de la cible réduites.', mods: (s, c, i, f) => { if (f && f.headshotsPerSec > 0) { const u = fightFrac(c.T, 1 / f.headshotsPerSec); s.bulletShredList.push(u * Math.abs(P(i, 'BulletResistReduction')) / 100); s.spiritShredList.push(u * Math.abs(P(i, 'MagicResistReduction')) / 100); } } },
    upgrade_spellslinger_headshots: { est: true, note: 'Tirs à la tête : résistance spirit de la cible réduite (cumulable).', mods: (s, c, i, f) => { if (f && f.headshotsPerSec > 0) { const stacks = Math.min(P(i, 'MaxStacks') || 1, Math.max(1, c.T * Math.min(f.headshotsPerSec, 1 / (P(i, 'ProcCooldown') || 1)) / 2)); s.spiritShredList.push(fightFrac(c.T, 1 / f.headshotsPerSec) * Math.abs(P(i, 'MagicResistReduction')) / 100 * stacks / (P(i, 'MaxStacks') || 1) + Math.abs(P(i, 'TechArmorDamageReduction')) / 100 * 0); s.spiritLs += P(i, 'AbilityLifestealPercentHero') / 100 * fightFrac(c.T, 1 / f.headshotsPerSec); } } },
    // --- accumulation par balles
    upgrade_toxic_bullets: { est: true, note: 'Les balles accumulent un poison : dégâts sur la durée selon les PV max de la cible.', extra: (s, c, f, i) => { const t = buildUpTime(i, f); if (!isFinite(t) || t >= c.T) return {}; const ticks = Math.floor(Math.min(P(i, 'DotDuration'), c.T - t) / P(i, 'TickRate')); const pct = scaled(i, 'DotHealthPercent', f.spiritPower) / 100; return { spirit: ticks * pct * f.targetHp * f.spiritMult, notes: `poison déclenché après ${t.toFixed(1)} s` }; } },
    upgrade_inhibitor: { est: true, note: 'Les balles accumulent un affaiblissement : la cible inflige moins de dégâts.', mods: (s, c, i, f) => { if (!f) return; const t = buildUpTime(i, f); if (isFinite(t) && t < c.T) s.enemyDmgReduction = stackMul([s.enemyDmgReduction, fightFrac(c.T, t) * Math.abs(P(i, 'OutgoingDamagePenaltyPercent')) / 100]); } },
    upgrade_tech_overflow: { est: true, note: 'En tirant sur un héros : cadence, spirit et vol de vie spirit après accumulation.', mods: (s, c, i, f) => { if (!f) return; const t = buildUpTime(i, f); if (!isFinite(t) || t >= c.T) return; const u = Math.min(fightFrac(c.T, t), P(i, 'AbilityDuration') / c.T); s.fireRatePct += u * P(i, 'BonusFireRate') / 100; s.spirit += u * P(i, 'BonusSpirit'); s.spiritLs += u * P(i, 'BonusSpiritLifesteal') / 100; } },
    upgrade_slowing_bullets: { est: true, note: 'Les balles accumulent un ralentissement (cible plus facile à toucher).', mods: (s, c, i, f) => { if (!f) return; const t = buildUpTime(i, f); if (isFinite(t) && t < c.T) (s.ccSlows ||= []).push({ pct: P(i, 'SlowPercent') / 100, time: Math.min(c.T - t, P(i, 'SlowDuration') * Math.ceil((c.T - t) / Math.max(t, P(i, 'SlowDuration')))) }); } },
    upgrade_weighted_shots: { est: true, note: 'Les balles accumulent un ralentissement (cible plus facile à toucher).', mods: (s, c, i, f) => { if (!f) return; const t = buildUpTime(i, f); if (isFinite(t) && t < c.T) (s.ccSlows ||= []).push({ pct: P(i, 'SlowPercent') / 100, time: Math.min(c.T - t, P(i, 'SlowDuration') * Math.ceil((c.T - t) / Math.max(t, P(i, 'SlowDuration')))) }); } },
    upgrade_proc_silence: { est: true, note: 'Silencer : les balles réduisent les dégâts spirit de la cible, puis la réduisent au silence.', mods: (s, c, i, f) => { if (!f) return; const t = buildUpTime(i, f); if (isFinite(t) && t < c.T) { s.enemySpiritDmgReduction = fightFrac(c.T, t) * Math.abs(P(i, 'TechDamageReduction')) / 100; s.ccSilence = (s.ccSilence || 0) + Math.min(c.T - t, P(i, 'SilenceDuration')); } } },
    // --- chance par balle
    upgrade_chain_lightning: { est: true, note: 'Chance par balle d\'électrocuter la cible (dégâts spirit).', extra: (s, c, f, i) => ({ spirit: chanceProcs(c.T, f, P(i, 'ProcChance'), P(i, 'ProcCooldown')) * scaled(i, 'DamagePerChain', f.spiritPower) * f.spiritMult }) },
    upgrade_capacitor: { est: true, note: 'Chance par balle d\'électrocuter la cible (l\'actif n\'est pas compté).', extra: (s, c, f, i) => ({ spirit: chanceProcs(c.T, f, P(i, 'ProcChance'), P(i, 'ProcCooldown')) * scaled(i, 'DamagePerChain', f.spiritPower) * f.spiritMult }) },
    upgrade_siphon_bullets: { est: true, note: 'Les balles volent des PV max à la cible (recharge 1,2 s).', extra: (s, c, f, i) => { const n = f.hitsPerSec > 0 ? Math.floor(c.T / Math.max(P(i, 'ProcCooldown'), 1 / f.hitsPerSec)) : 0; const steal = n * P(i, 'HealthStealPctHero') / 100 * f.targetHp; return { spirit: steal, heal: steal, notes: `${n} vols` }; } },
    upgrade_express_shot: { est: true, note: 'Toutes les 8 s, le tir suivant part en double avec dégâts augmentés.', extra: (s, c, f, i) => { const n = f.shotsPerSec > 0 ? 1 + Math.floor(c.T / P(i, 'AbilityCooldown')) : 0; return { bullet: n * f.bulletHitDamage * f.pellets * c.accuracy * (1 + P(i, 'ProcBaseAttackDamagePercent') / 100) }; } },
    upgrade_intensifying_clip: { est: true, note: 'Dégâts d\'arme qui montent en tirant sans s\'arrêter (2,5 s pour le maximum).', mods: (s, c, i, f) => { if (!f) return; const M = Math.min(f.magTime, c.T), R = P(i, 'ShootDurationForMax'); const avg = M <= R ? M / R / 2 : (M - R / 2) / M; s.weaponPct += avg * P(i, 'BaseAttackDamagePercentAtMaxDuration') / 100; } },
    upgrade_glass_cannon: { util: true, note: 'Bonus par élimination non compté (dépend de la partie).', mods: () => {} },
    upgrade_reinforcing_casings: { est: true, note: 'Résistance aux balles qui monte quand tes balles touchent.', mods: (s, c, i, f) => { if (!f) return; const stacks = Math.min(P(i, 'MaxArmorStacks'), f.shotsHitPerSec * c.T / 2); s.bulletResList.push(stacks * P(i, 'BulletResistPerStack') / 100); } },
    // --- dégâts spirit déclencheurs
    upgrade_magic_vulnerability: { est: true, note: 'Infliger des dégâts spirit réduit la résistance spirit de la cible.', mods: (s, c, i, f) => { if (f && f.spiritSources > 0) s.spiritShredList.push(fightFrac(c.T, f.firstSpiritAt) * Math.abs(P(i, 'TechArmorDamageReduction')) / 100); } },
    upgrade_bullet_resist_shredder: { est: true, note: 'Infliger des dégâts spirit réduit l\'armure balles de la cible.', mods: (s, c, i, f) => { if (f && f.spiritSources > 0) s.bulletShredList.push(fightFrac(c.T, f.firstSpiritAt) * Math.abs(P(i, 'BulletArmorReduction')) / 100); } },
    upgrade_tech_defense_shredders: { est: true, note: 'Les balles réduisent la résistance spirit et donnent du vol de vie spirit.', mods: (s, c, i, f) => { if (f && f.hitsPerSec > 0) { const u = fightFrac(c.T, 1 / f.hitsPerSec); s.spiritShredList.push(u * Math.abs(P(i, 'TechArmorDamageReduction')) / 100); s.spiritLs += u * P(i, 'AbilityLifestealPercentHero') / 100; } } },
    upgrade_escalating_exposure: { est: true, note: 'Les dégâts spirit amplifient tes dégâts spirit suivants (cumulable).', mods: (s, c, i, f) => { if (!f || !f.spiritSources) return; const maxS = P(i, 'MaxStacks'); const rate = Math.min(f.spiritHitsPerSec, 1 / P(i, 'ProcCooldown')); const avg = Math.min(maxS, rate * c.T / 2); s.spiritAmpPct += avg * P(i, 'MagicIncreasePerStack') / 100; } },
    upgrade_mystic_regeneration: { est: true, note: 'Infliger des dégâts spirit donne de la régénération.', mods: (s, c, i, f) => { if (f && f.spiritSources) s.regen += fightFrac(c.T, f.firstSpiritAt) * P(i, 'Regeneration'); } },
    upgrade_resonant_healing: { est: true, note: 'Infliger des dégâts spirit donne de la régénération.', mods: (s, c, i, f) => { if (f && f.spiritSources) s.regen += fightFrac(c.T, f.firstSpiritAt) * P(i, 'Regeneration'); } },
    upgrade_magic_burst: { est: true, note: 'Mystic Burst : un sort de plus de 80 dégâts inflige des dégâts en plus (recharge 14 s).', extra: (s, c, f, i) => burstProc(c, f, i, P(i, 'MinimumDamage'), (dmg) => scaled(i, 'Damage', f.spiritPower) * f.spiritMult) },
    upgrade_magic_shock: { est: true, note: 'Mystic Shock : sort de plus de 165 dégâts → dégâts en plus + % PV actuels, ignore la résistance.', extra: (s, c, f, i) => burstProc(c, f, i, P(i, 'MinimumDamage'), () => (scaled(i, 'Damage', f.spiritPower) + P(i, 'CurrentHealthDamage') / 100 * f.targetHp * 0.75) * f.spiritAmpMult) },
    upgrade_tech_damage_pulse: { est: true, note: 'Impulsion de dégâts spirit toutes les 1,4 s si un ennemi est à moins de 9 m.', extra: (s, c, f, i) => (near(c, P(i, 'DamagePulseRadius')) > 0 ? { spirit: near(c, P(i, 'DamagePulseRadius')) * Math.floor(c.T / P(i, 'AbilityCooldown')) * scaled(i, 'DamagePulseAmount', f.spiritPower) * f.spiritMult } : { notes: 'cible trop loin' }) },
    upgrade_spirit_burn: { est: true, note: 'Plus de 500 dégâts spirit en 5 s → explosion et brûlure.', extra: (s, c, f, i) => (f.spiritRaw >= P(i, 'DamageThreshold') ? { spirit: (P(i, 'ExplosionDamage') + scaled(i, 'DPS', f.spiritPower) * Math.min(P(i, 'DebuffDuration'), c.T / 2)) * f.spiritMult } : { notes: 'seuil de 500 dégâts spirit non atteint' }) },
    upgrade_ultimate_burst: { est: true, note: 'Ton ultime inflige des dégâts spirit en plus et étourdit (une fois par lancer).', mods: (s, c, i, f) => { if (f && f.ultCasts) s.ccHard = (s.ccHard || 0) + f.ultCasts * P(i, 'StunDuration'); }, extra: (s, c, f, i) => ({ spirit: (f.ultCasts || 0) * scaled(i, 'Damage', f.spiritPower) * f.spiritMult }) },
    upgrade_ethereal_bullets: { est: true, note: 'Sort imprégné : charge de dégâts spirit et balles bonus jusqu\'au rechargement (approximation).', extra: (s, c, f, i) => { const casts = f.totalCasts > 0 ? 1 + Math.floor(c.T / P(i, 'AbilityChargeUpTime')) : 0; const bullets = Math.min(f.hitsPerSec * c.T, casts * f.clip); return { spirit: (casts * scaled(i, 'Damage', f.spiritPower) + bullets * scaled(i, 'BulletsBonusMagicDamage', f.spiritPower) / 100 * f.baseBullet) * f.spiritMult }; } },
    upgrade_quick_silver: { est: true, note: 'Sort imprégné : charge de dégâts spirit (approximation).', extra: (s, c, f, i) => { const casts = f.totalCasts > 0 ? 1 + Math.floor(c.T / P(i, 'AbilityChargeUpTime')) : 0; return { spirit: casts * scaled(i, 'Damage', f.spiritPower) * f.spiritMult }; } },
    upgrade_enchanted_holsters: { est: true, note: 'Chaque sort lancé : cadence et rechargement améliorés (cumulable).', mods: (s, c, i, f) => { if (!f) return; const st = Math.min(P(i, 'MaxStacks'), f.totalCasts / 2); s.fireRatePct += st * P(i, 'BonusFireRate') / 100; s.reloadPct += st * Math.abs(P(i, 'ReloadSpeedMultipler')) / 100; } },
    upgrade_magic_storm: { note: 'Imprégnation : spirit en plus sur le sort choisi.', imbue: 'spirit', mods: () => {} },
    upgrade_bulletshredimbue: { est: true, note: 'Sort imprégné touchant un héros : dégâts d\'arme en plus.', mods: (s, c, i, f) => { if (f && f.totalCasts > 0) s.weaponPct += fightFrac(c.T, f.firstSpiritAt) * P(i, 'WeaponPowerPerStack') / 100; } },
    upgrade_mystic_reverb: { util: true, note: 'Sort imprégné : écho de dégâts autour de la cible (non chiffré : zone).', mods: () => {} },
    upgrade_healbane: { util: true, note: 'Réduit les soins de la cible (pas de dégâts directs).', mods: () => {} },
    upgrade_suppressor: { est: true, note: 'Les dégâts spirit réduisent la cadence de la cible.', mods: (s, c, i, f) => { if (f && f.spiritSources) s.enemyFireRateSlow = Math.max(s.enemyFireRateSlow || 0, fightFrac(c.T, f.firstSpiritAt) * Math.min(1, P(i, 'AbilityDuration') * Math.max(1, f.totalCasts) / c.T) * P(i, 'FireRateSlow') / 100); } },
    // --- barrières et défense
    upgrade_weapon_shielding: { est: true, note: 'Barrière (et résistance balles) quand tu prends beaucoup de dégâts de balles, une fois par combat.', mods: (s, c, i) => { s.bulletResList.push(0.5 * Math.min(1, P(i, 'BarrierDuration') / c.T) * P(i, 'BulletResist') / 100); }, extra: (s, c, f, i) => ({ barrier: P(i, 'CombatBarrier') }) },
    upgrade_spirit_bubble: { est: true, note: 'Barrière (et résistance spirit) quand tu prends beaucoup de dégâts spirit, une fois par combat.', mods: (s, c, i) => { s.spiritResList.push(0.5 * Math.min(1, P(i, 'BarrierDuration') / c.T) * P(i, 'TechResist') / 100); }, extra: (s, c, f, i) => ({ barrier: P(i, 'CombatBarrier') }) },
    upgrade_diviners_kevlar: { est: true, note: 'Barrière quand tu lances ton ultime.', extra: (s, c, f, i) => ({ barrier: f.ultCasts ? P(i, 'CombatBarrier') : 0 }) },
    upgrade_vex_barrier: { util: true, note: 'Barrière si tu es étourdi ou réduit au silence (non compté par défaut).', mods: () => {} },
    upgrade_spellbreaker: { est: true, note: 'Réduit le prochain gros dégât spirit reçu (recharge 9 s).', extra: (s, c, f, i) => ({ ehpBonus: (1 + Math.floor(c.T / P(i, 'AbilityCooldown'))) * P(i, 'DamageThreshold') * P(i, 'SpiritDamageReductionProc') / 100 * (1 - c.incomingBullet) }) },
    upgrade_deflecting_armor: { est: true, note: 'Chance de dévier les balles reçues.', mods: (s, c, i) => { s.bulletResList.push(P(i, 'DeflectionPercent') / 100); } },
    upgrade_chonky: { util: true, note: 'Régénération hors combat (non comptée en combat).', mods: () => {} },
    upgrade_cheat_death: { util: true, note: 'Immunité à la mort pendant 4,5 s (non chiffrée).', mods: () => {} },
    upgrade_debuff_reducer: { util: true, note: 'Réduit la durée des effets négatifs (non chiffré).', mods: () => {} },
    upgrade_cardio_calibrator: { util: true, note: 'Résistance aux ralentissements (non chiffrée).', mods: () => {} },
    upgrade_fleetfoot_boots: { util: true, note: 'Déplacement (non chiffré).', mods: () => {} },
    upgrade_superior_stamina: { util: true, note: 'Mobilité (non chiffrée).', mods: () => {} },
    upgrade_trophy_collector: { util: true, note: 'Bonus par élimination/assistance (non chiffré).', mods: () => {} },
    upgrade_healing_booster: { note: 'Soins augmentés.', mods: (s, c, i) => { s.healAmpPct += P(i, 'HealAmpCastPercent') / 100; } },
    upgrade_veil_walker: { util: true, note: 'Furtivité et soin au passage d\'un voile (non chiffré).', mods: () => {} },
    upgrade_arcane_surge: { util: true, note: 'Après un dash-saut : spirit en plus sur le sort suivant (non compté).', mods: () => {} },
    upgrade_kinetic_sash: { util: true, note: 'Après un dash-saut : cadence et munitions (non compté).', mods: () => {} },
    upgrade_active_reload: { est: true, note: 'Rechargement parfait : cadence et vol de vie (suppose 50 % de réussite).', mods: (s, c, i, f) => { if (!f || f.magTime >= c.T) return; const u = 0.5 * Math.min(1, P(i, 'AbilityDuration') / c.T) * fightFrac(c.T, f.magTime); s.fireRatePct += u * P(i, 'BonusFireRate') / 100; s.bulletLs += u * P(i, 'BulletLifestealPercent') / 100; } },
    upgrade_magic_slow: { est: true, note: 'Les dégâts spirit ralentissent la cible.', mods: (s, c, i, f) => { if (f && f.totalCasts) (s.ccSlows ||= []).push({ pct: P(i, 'MovementSpeedSlow') / 100, time: Math.min(c.T, f.totalCasts * P(i, 'AbilityDuration')) }); } },
    upgrade_bullet_armor_reduction_aura: { note: 'Aura : armure balles des ennemis proches réduite (doublée en 1 contre 1).', mods: (s, c, i) => { s.bulletShredList.push(near(c, P(i, 'Radius')) * Math.abs(P(i, 'BulletArmorReduction')) * (P(i, 'SingleTargetPlayerMultiplier') || 1) / 100); } },
    upgrade_dps_aura: { note: 'Aura de résistance aux balles (l\'actif n\'est pas compté).', mods: (s, c, i) => { s.bulletResList.push(P(i, 'BulletResist') / 100); } },
    upgrade_counterspell: { note: 'Parade de sort (mêlée/parade non modélisées).', melee: true, mods: () => {} },
    // --- passifs sans texte d'infobulle (repérés par leurs propriétés)
    upgrade_medic_bullets: { note: 'Le prochain tir soigne (recharge 6 s).', extra: (s, c, f, i) => ({ heal: procCount(c.T, P(i, 'AbilityCooldown') || 6, f.hitsPerSec) * P(i, 'HealFromHero') }) },
    upgrade_crackshot: { note: 'Le prochain tir inflige des dégâts spirit en plus (recharge 8 s).', extra: (s, c, f, i) => ({ spirit: procCount(c.T, P(i, 'AbilityCooldown') || 8, f.hitsPerSec) * scaled(i, 'ProcBonusMagicDamage', f.spiritPower) * f.spiritMult }) },
    upgrade_burst_fire: { note: 'Toucher un héros donne de la cadence pendant 4,5 s (recharge 9 s).', mods: (s, c, i) => { const n = 1 + Math.floor(c.T / P(i, 'AbilityCooldown')); s.fireRatePct += Math.min(c.T, n * P(i, 'AbilityDuration')) / c.T * P(i, 'ActivatedFireRate') / 100; } },
    upgrade_critshot: { est: true, note: 'Chance par balle de doubler les dégâts d\'arme de la balle (25 %).', extra: (s, c, f, i) => ({ bullet: f.hitsTotal * P(i, 'ProcChance') / 100 * P(i, 'CritDamagePercent') / 100 * f.bulletHitDamage * f.bulletMult }) },
    upgrade_ricochet: { est: true, note: 'Les balles rebondissent sur les ennemis proches : compté seulement en teamfight (1 ennemi proche en moyenne).', extra: (s, c, f, i) => ({ bullet: (c.T >= 12 ? 1 : 0) * f.weaponDmg * P(i, 'RicochetDamagePercent') / 100, notes: c.T >= 12 ? 'dégâts sur un autre ennemi' : 'pas d\'autre ennemi proche' }) },
    upgrade_weapon_backstabber: { est: true, note: 'Stalker : au corps à corps (8 m), blessure : dégâts spirit sur la durée et armure balles réduite.', mods: (s, c, i) => { s.bulletShredList.push(near(c, P(i, 'ProcRadius')) * Math.min(1, P(i, 'AbilityDuration') / P(i, 'AbilityCooldown')) * Math.abs(P(i, 'BulletResistReduction')) / 100); }, extra: (s, c, f, i) => (near(c, P(i, 'ProcRadius')) > 0 ? { spirit: near(c, P(i, 'ProcRadius')) * Math.min(c.T, (1 + Math.floor(c.T / P(i, 'AbilityCooldown'))) * P(i, 'AbilityDuration')) * scaled(i, 'DPS', f.spiritPower) * f.spiritMult } : { notes: 'cible trop loin' }) },
    upgrade_berserker: { est: true, note: 'Dégâts d\'arme qui montent avec les dégâts reçus (suppose un adversaire aussi fort que toi).', mods: (s, c, i, f) => { if (!f) return; const taken = f.totalDps * c.T; s.weaponPct += Math.min(P(i, 'MaxStacks'), taken / P(i, 'DamageToStack')) / 2 * P(i, 'WeaponPowerPerStack') / 100; } },
    upgrade_rechargingbullets: { est: true, note: 'Après 200 dégâts d\'arme, recharge un sort à charges (recharge 25 s).', extra: (s, c, f, i) => { const ch = (f.charged || []); if (!ch.length || f.weaponDmg < P(i, 'DamageThreshold')) return { notes: ch.length ? 'seuil non atteint' : 'aucun sort à charges' }; const n = 1 + Math.floor(c.T / P(i, 'AbilityCooldown')); return { spirit: n * Math.max(...ch) * f.spiritMult * c.abilityHit }; } },
    upgrade_healbuff: { est: true, note: 'Te soigner donne de la cadence pendant 7 s (hors régénération et vol de vie).', mods: (s, c, i, f) => { if (f && f.healProcs > 0) s.fireRatePct += Math.min(1, P(i, 'BuffDuration') / c.T) * 0.6 * P(i, 'BonusFireRate') / 100; } },
    upgrade_juggernaut: { est: true, note: 'Les ennemis qui te tirent dessus tirent moins vite.', mods: (s, c, i) => { s.enemyFireRateSlow = Math.max(s.enemyFireRateSlow || 0, 0.8 * P(i, 'FireRateSlow') / 100); } },
    upgrade_absorbing_armor: { est: true, note: 'Witchmail : réduction de recharge, plus quand tu prends de gros dégâts spirit.', mods: (s, c, i) => { s.cdrList.push(P(i, 'CooldownReduction') / 100); } },
    upgrade_auto_cleanse: { util: true, note: 'Barrière quand tu es contrôlé (non compté).', mods: () => {} },
    upgrade_soaring_spirit: { note: 'Pas d\'effet passif en combat.', mods: () => {} },
    upgrade_health_stealing_magic: { note: 'Vol de vie spirit (stat innée).', mods: () => {} },
    // --- mêlée (non modélisée)
    upgrade_lifestrike_gauntlets: { melee: true, note: 'Effet de mêlée.' },
    upgrade_melee_rebuttal: { melee: true, note: 'Effet de parade.' },
    upgrade_acolytes_glove: { melee: true, note: 'Effet de mêlée.' },
    upgrade_melee_charge: { melee: true, note: 'Effet de mêlée.' },
    upgrade_boxing_glove: { melee: true, note: 'Effet de mêlée.' },
    upgrade_spirit_snatch: { melee: true, note: 'Effet de mêlée.' },
    upgrade_crushing_fists: { melee: true, note: 'Effet de mêlée.' },
  };

  // Part du combat où la cible est à moins de m mètres (ou à plus de m mètres).
  function near(c, m) { return c.dists.reduce((a, [d, w]) => a + (d <= m ? w : 0), 0); }
  function far(c, m) { return c.dists.reduce((a, [d, w]) => a + (d >= m ? w : 0), 0); }

  function scaled(item, key, sp) {
    const p = item.props[key];
    if (!p) return 0;
    return p.v + ((!p.st || p.st === 'ETechPower') && p.ss ? p.ss * sp : 0);
  }
  // Nombre de déclenchements d'un effet « prochain tir à la tête » avec recharge.
  function procCount(T, cd, hsPerSec) {
    if (!(hsPerSec > 0)) return 0;
    const first = 1 / hsPerSec;
    if (first > T) return 0;
    return 1 + Math.floor((T - first) / Math.max(cd, first));
  }
  function chanceProcs(T, f, chancePct, cd) {
    const rate = Math.min(f.hitsPerSec * chancePct / 100, cd > 0 ? 1 / cd : Infinity);
    return rate * T;
  }
  function buildUpTime(i, f) {
    const per = P(i, 'BuildUpPerShot') * (f.procScale || 1);
    if (!(per > 0) || !(f.shotsHitPerSec > 0)) return Infinity;
    return 100 / per / f.shotsHitPerSec;
  }
  function burstProc(c, f, i, threshold, dmgFn) {
    const big = (f.abilityHits || []).filter((h) => h.raw >= threshold);
    if (!big.length) return { notes: `aucun sort au-dessus de ${threshold} dégâts` };
    const cd = P(i, 'AbilityCooldown') || P(i, 'AbilityChargeUpTime');
    const n = Math.min(big.reduce((a, h) => a + h.casts, 0), 1 + Math.floor(c.T / cd));
    return { spirit: n * dmgFn() };
  }

  const GENERIC_PROPS = new Set(['AbilityUnitTargetLimit', 'AbilityCooldownBetweenCharge', 'ChannelMoveSpeed', 'AbilityCastRange', 'AbilityCastDelay',
    'AbilityChannelTime', 'AbilityCooldown', 'AbilityDuration', 'AbilityCharges', 'AbilityPostCastDuration', 'ProcChance', 'TechPower', 'WeaponPower']);
  // Un item a un effet passif si son infobulle en décrit un, OU s'il a des propriétés non innées
  // (hors champs génériques). Pour un actif, seules les propriétés marquées « passive » comptent.
  function hasPassiveEffect(item) {
    if ((item.text || []).some((t) => t.type === 'passive')) return true;
    return Object.entries(item.props).some(([k, p]) => p.v !== 0 && p.sec !== 'innate' && !GENERIC_PROPS.has(k) && (item.active ? p.sec === 'passive' : p.sec !== 'active'));
  }
  // ---------------------------------------------------------------- objets actifs
  // Valeur moyenne : utilisé dès qu'il est prêt. Plus on a d'actifs, moins on pense à les utiliser :
  // le 1er compte à 90 %, le 2e à 55 %, le 3e et suivants à 30 %.
  const ACTIVE_USE = [0.9, 0.55, 0.3];
  const AP = (i, k) => (i.props[k] && i.props[k].sec === 'active' ? i.props[k].v : 0);
  function activeUses(i, c, s) {
    const cd = (P(i, 'AbilityCooldown') || 0) * (1 - (s.itemCdr || 0));
    return cd > 0 ? 1 + Math.floor(c.T / cd) : 1;
  }
  function activeUptime(i, c, s, uses, use) {
    const dur = (P(i, 'AbilityDuration') || P(i, 'BuffDuration') || P(i, 'CasterBuffDuration') || 0) * (1 + s.durationPct);
    return dur > 0 ? Math.min(c.T, uses * dur) / c.T * use : 0;
  }
  function activeMods(s, c, i, use) {
    const uses = activeUses(i, c, s);
    const up = activeUptime(i, c, s, uses, use);
    const fr = AP(i, 'ActiveBonusFireRate') || AP(i, 'BonusFireRate');
    if (fr) s.fireRatePct += up * fr / 100;
    const wd = AP(i, 'BaseAttackDamagePercent');
    if (wd) s.weaponPct += Math.min(1, (P(i, 'AbilityDuration') || c.T) / c.T) * use * wd / 100;
    const sp = AP(i, 'BonusSpirit');
    if (sp) s.spirit += up * sp;
    const br = AP(i, 'BulletResist') || AP(i, 'BuffBulletResist');
    if (br) s.bulletResList.push(up * br / 100);
    const tr = AP(i, 'TechResist') || AP(i, 'BuffTechResist');
    if (tr) s.spiritResList.push(up * tr / 100);
    const ls = AP(i, 'ActiveBonusLifesteal');
    if (ls) s.bulletLs += up * ls / 100;
    const als = AP(i, 'AbilityLifestealPercentHero');
    if (als) s.spiritLs += up * als / 100;
    const bShred = Math.abs(AP(i, 'BulletArmorReduction'));
    if (bShred) s.bulletShredList.push(up * bShred / 100);
    const sShred = Math.abs(AP(i, 'MagicResistReduction'));
    if (sShred) s.spiritShredList.push(Math.min(1, (P(i, 'ResistReductionDuration') || P(i, 'AbilityDuration') || 0) * uses / c.T) * use * sShred / 100);
    const frs = AP(i, 'FireRateSlow');
    if (frs) s.enemyFireRateSlow = Math.max(s.enemyFireRateSlow || 0, up * frs / 100);
    const outPen = Math.abs(AP(i, 'OutgoingDamagePenaltyPercent'));
    if (outPen) s.enemyDmgReduction = stackMul([s.enemyDmgReduction, up * outPen / 100]);
    const amp = AP(i, 'PercentDamage');
    if (amp) s.allDmgPct += up * amp / 100;
    // contrôles
    const hard = AP(i, 'FreezeDuration') || AP(i, 'TetherDuration') || (i.cls === 'upgrade_target_stun' ? P(i, 'StunDuration') : 0) || AP(i, 'StunDuration');
    if (hard) s.ccHard = (s.ccHard || 0) + uses * use * hard;
    const slow = AP(i, 'SlowPercent') || AP(i, 'MovementSpeedSlow') || AP(i, 'MaxSlowPercent');
    if (slow) (s.ccSlows ||= []).push({ pct: slow / 100, time: Math.min(c.T, uses * use * (P(i, 'SlowDuration') || P(i, 'AbilityDuration') || 2)) });
    if (i.cls === 'upgrade_targeted_silence') s.ccSilence = (s.ccSilence || 0) + uses * use * (P(i, 'AbilityDuration') || 3);
    if (i.cls === 'upgrade_greater_withering_whip') s.enemyFireRateSlow = Math.max(s.enemyFireRateSlow || 0, up * 0.5); // désarme : la cible tire beaucoup moins
  }
  function activeExtra(s, c, f, i, use) {
    const uses = activeUses(i, c, s) * use;
    let spirit = 0, heal = 0, barrier = 0;
    const dmg = Math.max(scaled(i, 'Damage', f.spiritPower) * (AP(i, 'Damage') ? 1 : 0), scaled(i, 'ImpactDamage', f.spiritPower) * (AP(i, 'ImpactDamage') ? 1 : 0));
    const dur = P(i, 'AbilityDuration') || 0;
    const dps = AP(i, 'DPS') ? scaled(i, 'DPS', f.spiritPower) * Math.min(dur || 1, c.T) : 0;
    const hpDot = AP(i, 'DotHealthPercent') ? scaled(i, 'DotHealthPercent', f.spiritPower) / 100 * f.targetHp * Math.min(dur, c.T) : 0;
    const scourge = AP(i, 'MaxHealthPercentAsDPS') ? scaled(i, 'MaxHealthPercentAsDPS', f.spiritPower) / 100 * f.targetHp * Math.min(dur, c.T) : 0;
    spirit = (dmg + dps + hpDot + scourge) * uses * f.spiritMult;
    if (AP(i, 'TotalHealthRegen')) heal += scaled(i, 'TotalHealthRegen', f.spiritPower) * Math.min(1, c.T / Math.max(1, P(i, 'RegenDuration') || 1)) * uses;
    if (AP(i, 'HealOnActivate')) heal += P(i, 'HealOnActivate') * uses;
    if (AP(i, 'HealPercentAmount')) heal += P(i, 'HealPercentAmount') / 100 * f.myMaxHp * uses;
    if (AP(i, 'HealPerStack')) heal += scaled(i, 'HealPerStack', f.spiritPower) * Math.min(P(i, 'MaxStacks') || 1, c.T) * uses;
    const bar = AP(i, 'CombatBarrier') ? scaled(i, 'CombatBarrier', f.spiritPower) : AP(i, 'GuardianWardCombatBarrier');
    if (bar) barrier += bar * uses;
    // Echo Shard : relance le sort imprégné ; Refresher : relance tous les sorts
    let extraCasts = 0;
    if (i.cls === 'upgrade_ability_power_shard') extraCasts = Math.max(0, ...(f.abilityHits || []).map((h) => h.raw)) * uses;
    if (i.cls === 'upgrade_ability_refresher') extraCasts = (f.abilityHits || []).reduce((a, h) => a + h.raw, 0) * use;
    spirit += extraCasts * f.spiritMult * c.abilityHit;
    return { spirit, heal, barrier };
  }
  // Effet actif chiffré par le modèle générique ?
  function activeModeled(i) {
    const keys = ['ActiveBonusFireRate', 'BonusFireRate', 'BaseAttackDamagePercent', 'BonusSpirit', 'BulletResist', 'BuffBulletResist', 'TechResist', 'BuffTechResist',
      'ActiveBonusLifesteal', 'AbilityLifestealPercentHero', 'BulletArmorReduction', 'MagicResistReduction', 'FireRateSlow', 'OutgoingDamagePenaltyPercent', 'PercentDamage',
      'FreezeDuration', 'TetherDuration', 'StunDuration', 'SlowPercent', 'MovementSpeedSlow', 'MaxSlowPercent', 'Damage', 'ImpactDamage', 'DPS', 'DotHealthPercent',
      'MaxHealthPercentAsDPS', 'TotalHealthRegen', 'HealOnActivate', 'HealPercentAmount', 'HealPerStack', 'CombatBarrier', 'GuardianWardCombatBarrier'];
    return keys.some((k) => AP(i, k)) || ['upgrade_ability_power_shard', 'upgrade_ability_refresher', 'upgrade_target_stun', 'upgrade_targeted_silence', 'upgrade_greater_withering_whip'].includes(i.cls);
  }

  function itemStatus(item) {
    const proc = Object.prototype.hasOwnProperty.call(PROCS, item.cls) ? PROCS[item.cls] : undefined;
    const hasPassive = hasPassiveEffect(item);
    if (proc && proc.melee) return { code: 'partiel', why: 'effet de mêlée non modélisé' };
    if (proc && proc.util) return { code: item.active ? 'partiel' : 'util', why: 'effet utilitaire (déplacement, contrôle…) non chiffré' };
    if (hasPassive && proc === undefined) return { code: 'non', why: 'effet passif pas encore codé' };
    if (item.active) return activeModeled(item) ? { code: 'estime', why: 'effet actif compté en valeur moyenne (utilisé dès qu\'il est prêt)' } : { code: 'partiel', why: 'effet actif utilitaire (déplacement, furtivité…) non chiffré' };
    if (proc && proc.est) return { code: 'estime', why: 'effet calculé avec des hypothèses à vérifier en sandbox' };
    return { code: 'ok', why: '' };
  }

  // ---------------------------------------------------------------- arme
  function falloffAt(w, distM) {
    const d = distM * UNITS_PER_M;
    const s = w.damage_falloff_start_range, e = w.damage_falloff_end_range;
    if (!(e > s) || d <= s) return w.damage_falloff_start_scale ?? 1;
    if (d >= e) return w.damage_falloff_end_scale ?? 1;
    const t = (d - s) / (e - s);
    return (w.damage_falloff_start_scale ?? 1) + t * ((w.damage_falloff_end_scale ?? 1) - (w.damage_falloff_start_scale ?? 1));
  }
  function critAt(w, distM) {
    const d = distM * UNITS_PER_M;
    const a = w.crit_bonus_start ?? 1.65, b = w.crit_bonus_end ?? a;
    const s = w.crit_bonus_start_range ?? 0, e = w.crit_bonus_end_range ?? 0;
    if (!(e > s) || d <= s) return a;
    if (d >= e) return b;
    return a + (d - s) / (e - s) * (b - a);
  }

  // Cadence et chargeur, sans cible. Reproduit les champs calculés par l'API pour 0 item.
  function weaponCore(w, fireRatePct, clipPct, clipFlat, reloadPct) {
    const burst = w.burst_shot_count || 1;
    const cycle = ((w.cycle_time || 0) + (burst > 1 ? burst * (w.intra_burst_cycle_time || 0) : 0)) / (1 + fireRatePct);
    const ammoPerSec = burst / cycle; // munitions consommées par seconde
    const clip = Math.max(1, Math.round(w.clip_size * (1 + clipPct)) + clipFlat);
    const magTime = clip / ammoPerSec;
    const reload = (w.reload_duration || 0) * (1 - clamp(reloadPct, 0, 0.9)) + RELOAD_EXTRA;
    return { burst, cycle, ammoPerSec, clip, magTime, reload, pellets: w.bullets || 1 };
  }
  function ammoFired(core, T) {
    const period = core.magTime + core.reload;
    const k = Math.floor(T / period);
    const rem = T - k * period;
    return k * core.clip + Math.min(core.clip, rem * core.ammoPerSec);
  }

  // ---------------------------------------------------------------- sorts
  function abilityModel(ab, tier) {
    const props = {};
    for (const [k, p] of Object.entries(ab.props)) props[k] = { ...p };
    for (let t = 0; t < tier && t < ab.upgrades.length; t++) {
      for (const u of ab.upgrades[t]) {
        const p = props[u.name];
        if (!p || u.bonus === null) continue;
        if (u.kind === 'EAddToScale') p.ss = (p.ss || 0) + u.bonus;
        else if (u.kind === 'EMultiplyScale') p.ss = (p.ss || 0) * u.bonus;
        else if (u.kind === 'EMultiplyBase') p.v *= u.bonus;
        else p.v += u.bonus;
      }
    }
    return props;
  }

  function abilityDamage(ab, tier, s, ctx, imbue) {
    const props = abilityModel(ab, tier);
    const charges = Math.max(1, props.AbilityCharges ? props.AbilityCharges.v : 0);
    const isCharged = charges > 1;
    const isUlt = ab.type === 'ultimate';
    let sp = s.spiritTotal + (isCharged ? s.chargedSpirit : 0) + (imbue && imbue.spirit ? imbue.spirit : 0);
    const lines = [];
    // dégâts spirit (tech_damage) et dégâts de type balle (bullet_damage, ex. grenade de Rat King)
    const acc = { spirit: { instant: 0, dot: 0 }, bullet: { instant: 0, dot: 0 } };
    let barrier = 0;
    const durBase = props.AbilityDuration ? props.AbilityDuration.v : 0;
    const dur = durBase * (1 + s.durationPct + (imbue && imbue.duration ? imbue.duration : 0));
    for (const [k, p] of Object.entries(props)) {
      if (p.pct || !(p.v > 0 || p.ss > 0)) continue; // les % (de PV, de dégâts…) ne sont pas des valeurs fixes
      // Ce qui fait monter le sort : la puissance spirituelle (par défaut), ou les dégâts d'arme (ex. grenade
      // et ultime de Rat King), ou le niveau.
      const stat = p.st === 'EBaseWeaponDamageIncrease' ? { v: (s.weaponPctTotal || 0) * 100, l: '% dégâts d\'arme' }
        : p.st === 'ELevelUpBoons' ? { v: s.boons || 0, l: 'niveaux' }
        : !p.st || p.st === 'ETechPower' ? { v: sp, l: 'spirit' } : { v: 0, l: '' };
      const scale = stat.l ? (p.ss || 0) : 0;
      const val = p.v + scale * stat.v;
      if (/Barrier/i.test(k) && !/Percent|Pct/i.test(k)) { barrier = Math.max(barrier, val); continue; }
      const kind = p.c === 'tech_damage' ? 'spirit' : p.c === 'bullet_damage' && /Damage|DPS/.test(k) && !/Percent|Pct|Bonus/.test(k) ? 'bullet' : null;
      if (!kind) continue;
      const perSec = /per second|dps/i.test(p.l || '') || /DPS|PerSecond/.test(k);
      lines.push({ key: k, label: p.l || k, base: p.v, scale, value: val, perSec, kind, statL: stat.l, statV: stat.v });
      if (perSec) acc[kind].dot = Math.max(acc[kind].dot, val * (dur > 0 ? dur : 1));
      else acc[kind].instant = Math.max(acc[kind].instant, val);
    }
    // contrôles (par lancer) : étourdir/immobiliser = « dur », sommeil (se réveille aux dégâts), ralentissement
    const durMult = 1 + s.durationPct + (imbue && imbue.duration ? imbue.duration : 0);
    let hard = 0, sleep = 0, slowPct = 0, slowTime = 0;
    let healFlat = 0, healRegen = 0, healFromDmg = 0;
    for (const [k, p] of Object.entries(props)) {
      if (!(p.v > 0)) continue;
      if (/Self/i.test(k)) continue;
      if (/^(Stun|Immobilize|Tether|PullDown|Pull|Freeze|Lift|EnemyLift|InitialFreeze)(Duration|Time)$/.test(k)) hard = Math.max(hard, p.v * durMult);
      else if (k === 'SleepDuration') sleep = Math.max(sleep, p.v * durMult);
      else if (/Slow(Percent|Pct)|SlowAmount/i.test(k) && !/FireRate|Dash|Resist|Channel|Spin|PerStack|Damage/i.test(k)) slowPct = Math.max(slowPct, Math.abs(p.v) / 100);
      if (p.c === 'healing' && !/NonHero|Turret/i.test(k)) {
        const hv = p.v + ((!p.st || p.st === 'ETechPower') ? (p.ss || 0) * sp : 0);
        if (p.pct || /Mult|Factor/.test(k)) { if (/HealingFactor|LifeDrainHealthMult|AbilityLifesteal|HealPctVsHeroes|DamageHealMult$/.test(k)) healFromDmg = Math.max(healFromDmg, p.pct ? hv / 100 : hv); }
        else if (/Regen|PerSecond|Restored/i.test(k + (p.l || ''))) healRegen = Math.max(healRegen, hv);
        else if (/Heal/i.test(k)) healFlat = Math.max(healFlat, hv);
      }
    }
    if (slowPct > 0) {
      const sd = Object.entries(props).find(([k, p]) => /Slow(Duration|Time)$|SlowDuration/.test(k) && !/Self|Linger|Spin/.test(k) && p.v > 0);
      slowTime = (sd ? sd[1].v : props.DebuffDuration && props.DebuffDuration.v > 0 ? props.DebuffDuration.v : dur > 0 ? Math.min(dur, 4) : 1.5) * durMult;
    }
    // sorts qui explosent plusieurs fois (ex. grenade de Rat King : 3 détonations)
    const hitsPerCast = props.Detonations && props.Detonations.v > 1 ? props.Detonations.v : 1;
    const perCastSpirit = (acc.spirit.instant * hitsPerCast) + acc.spirit.dot;
    const perCastBullet = (acc.bullet.instant * hitsPerCast) + acc.bullet.dot;
    const perCast = perCastSpirit + perCastBullet;
    let cd = props.AbilityCooldown ? props.AbilityCooldown.v : 0;
    const cdr = stackMul([...s.cdrList, ...(isUlt ? s.ultCdrList : []), ...(imbue && imbue.cdr ? [imbue.cdr] : [])]);
    const cdEff = cd * (1 - cdr);
    const totalCharges = charges + (isCharged ? s.bonusCharges : 0);
    const useful = perCast > 0 || barrier > 0 || hard > 0 || sleep > 0 || slowPct > 0 || healFlat > 0 || healRegen > 0;
    const casts = useful ? (cdEff > 0 ? totalCharges + Math.floor(ctx.T / cdEff) : 1) : 0;
    return { cls: ab.cls, name: ab.name, img: ab.img, isUlt, isCharged, tier, spirit: sp, lines, perCast, perCastSpirit, perCastBullet, barrier, barrierTotal: barrier * Math.min(casts, 1 + Math.floor(ctx.T / 8)), cd, cdEff, cdr, charges: totalCharges, casts, raw: perCast * casts,
      cc: { hard, sleep, slowPct, slowTime }, heal: { flat: healFlat, regen: healRegen, fromDmg: healFromDmg }, rawSpirit: perCastSpirit * casts, rawBullet: perCastBullet * casts, duration: dur, durationBase: durBase };
  }

  // ---------------------------------------------------------------- cible
  function avgHeroHp(souls) {
    const hs = G.heroes;
    let sum = 0;
    for (const h of hs) {
      const { std } = heroLevel(h, souls);
      sum += h.start.max_health + std * (h.perLevel.MODIFIER_VALUE_BASE_HEALTH_FROM_LEVEL || 0);
    }
    return sum / hs.length;
  }
  function stageFor(netWorth) { return netWorth < 10000 ? 'early' : netWorth < 30000 ? 'mid' : 'late'; }
  function targetFor(ctx, netWorth) {
    const auto = !ctx.target || ctx.target === 'auto';
    const key = auto ? stageFor(netWorth || 0) : ctx.target;
    const t = TARGETS[key] || TARGETS.mid;
    // En mode auto, la cible a autant d'âmes que toi. Estimation : un tiers des âmes en vitalité
    // → bonus d'investissement + ~0,15 PV par âme.
    const souls = auto ? Math.max(netWorth || 0, 500) : t.souls;
    const vit = souls / 3;
    const hp = avgHeroHp(souls) * (1 + investBonus('vitality', vit).bonus / 100) + vit * 0.15;
    const base = { key, auto, label: t.label, souls, hp: Math.round(hp), bulletRes: t.bulletRes, spiritRes: t.spiritRes, estimated: true };
    if (ctx.targetOverride) return { ...base, ...ctx.targetOverride, estimated: false };
    return base;
  }

  // ---------------------------------------------------------------- calcul complet d'un build
  // Profils de combat : un seul réglage simple, choisi automatiquement selon le héros.
  const ARCHETYPES = {
    bruiser: { label: 'Bruiser', T: 12, dists: [[8, 0.6], [22, 0.4]], accuracy: 0.65, weight: 0.45, minVit: 0.3, desc: 'combats longs au contact, tu encaisses beaucoup' },
    tank: { label: 'Tank', T: 14, dists: [[8, 0.5], [22, 0.5]], accuracy: 0.6, weight: 0.35, minVit: 0.45, desc: 'combats longs, tu encaisses pour l\'équipe' },
    tireur: { label: 'Tireur', T: 8, dists: [[8, 0.2], [22, 0.6], [32, 0.2]], accuracy: 0.55, weight: 0.6, desc: 'tu tires à distance, combats moyens' },
    assassin: { label: 'Assassin', T: 5, dists: [[8, 0.6], [22, 0.4]], accuracy: 0.6, weight: 0.7, desc: 'tu entres, tu fais mal vite, tu ressors' },
    mage: { label: 'Mage', T: 8, dists: [[8, 0.3], [22, 0.7]], accuracy: 0.55, weight: 0.6, desc: 'dégâts de sorts à mi-distance' },
    polyvalent: { label: 'Polyvalent', T: 10, dists: [[8, 0.35], [22, 0.65]], accuracy: 0.6, weight: 0.5, desc: 'un peu de tout' },
  };
  let archCache = null;
  function autoArchetype(heroId) {
    if (!archCache) {
      archCache = new Map();
      for (const r of heroProfiles(15000, { profile: 'none' })) {
        const key = r.role.startsWith('Bruiser') ? 'bruiser' : r.role.startsWith('Tank') ? 'tank' : r.role.startsWith('Tireur') ? 'tireur'
          : r.role.startsWith('Assassin') ? (r.style === 'Arme (AD)' ? 'assassin' : 'mage') : r.role === 'Mage' ? 'mage' : 'polyvalent';
        archCache.set(r.id, key);
      }
    }
    return archCache.get(heroId) || 'polyvalent';
  }
  function resolveCtx(ctx, heroId) {
    const c = { ...DEFAULT_CTX, ...(ctx || {}) };
    let arch = null;
    if (heroId != null && c.profile !== 'none') {
      c.archetype = !c.profile || c.profile === 'auto' ? autoArchetype(heroId) : c.profile;
      c.archetypeAuto = !c.profile || c.profile === 'auto';
      arch = ARCHETYPES[c.archetype] || null;
    }
    c.T = c.fightTime || (c.preset === 'auto' && arch ? arch.T : (PRESETS[c.preset] || AUTO_FIGHT).T);
    if (c.distance === 'auto') {
      c.distM = null; c.dists = null;
      if (arch) {
        const h = idx.heroById.get(heroId);
        c.dists = h && (h.weapon.bullets || 1) >= 4 ? [[8, 0.75], [22, 0.25]] : arch.dists; // fusil à pompe : de près quoi qu'il arrive
        c.distM = Math.round(c.dists.reduce((a, [d, w]) => a + d * w, 0)); c.distAuto = true;
      }
    } else { c.distM = c.distanceM || (DISTANCES[c.distance] || DISTANCES.moyenne).m; c.dists = [[c.distM, 1]]; }
    // valeurs du profil, sauf si tu les as changées toi-même
    if (arch) {
      if (c.accuracy === DEFAULT_CTX.accuracy) c.accuracy = arch.accuracy;
      if (c.weight === DEFAULT_CTX.weight) c.weight = arch.weight;
    }
    return c;
  }

  function compute(state, ctxIn) {
    const hero = idx.heroById.get(state.heroId);
    if (!hero) throw new Error('Héros inconnu');
    const c = resolveCtx(ctxIn, state.heroId);
    if (!c.dists) { c.dists = autoDists(hero); c.distM = Math.round(c.dists.reduce((a, [d, w]) => a + d * w, 0)); c.distAuto = true; }
    const items = (state.items || []).map((cls) => idx.itemByCls.get(cls)).filter(Boolean);
    const spent = items.reduce((a, i) => a + i.cost, 0);
    const netWorth = state.netWorth || spent + Math.max(0, state.souls || 0);
    const { lvl, std } = heroLevel(hero, netWorth);
    const target = targetFor(c, netWorth);

    // 1. stats de base + items innés + investissement
    const base = emptyStats();
    for (const it of items) addInnate(base, it);
    base.spirit += state.extraSpirit || 0;
    base.weaponPct += state.extraWeaponPct || 0;
    const invest = {};
    for (const slot of ['weapon', 'vitality', 'spirit']) {
      const sp = items.filter((i) => i.slot === slot).reduce((a, i) => a + i.cost, 0);
      invest[slot] = { spent: sp, ...investBonus(slot, sp) };
    }

    const activeRank = new Map(items.filter((i) => i.active).map((i, k) => [i.cls, k]));
    // 2. deux passages : le second donne aux effets conditionnels les infos du premier (balles touchées…)
    let f = null, out = null;
    for (let pass = 0; pass < 2; pass++) {
      const s = JSON.parse(JSON.stringify(base));
      s.enemySpiritDmgReduction = 0; s.enemyFireRateSlow = 0;
      for (const it of items) {
        const proc = PROCS[it.cls];
        if (proc && proc.mods) proc.mods(s, c, it, f);
        if (it.active) activeMods(s, c, it, ACTIVE_USE[Math.min(2, activeRank.get(it.cls))]);
      }
      out = evaluate(hero, s, c, state, items, invest, target, lvl, std, f);
      f = out.f;
    }
    out.netWorth = netWorth; out.spent = spent; out.level = lvl;
    return out;
  }

  function evaluate(hero, s, c, state, items, invest, target, lvl, std, prevF) {
    const pl = hero.perLevel;
    const w = hero.weapon;

    // --- spirit
    s.spiritTotal = ((pl.MODIFIER_VALUE_TECH_POWER || 0) * std + s.spirit + invest.spirit.bonus) * (1 + s.spiritPct);
    s.weaponPctTotal = s.weaponPct + invest.weapon.bonus / 100;
    s.boons = std;

    // --- sorts
    const tiers = state.abilityTiers || [];
    const imbueTarget = state.imbue ?? null;
    const imbueEffects = {};
    for (const it of items) {
      const proc = PROCS[it.cls];
      if (!proc || !proc.imbue) continue;
      if (proc.imbue === 'cdr') imbueEffects.cdr = stackMul([imbueEffects.cdr || 0, P(it, 'CooldownReduction') / 100]);
      if (proc.imbue === 'duration') imbueEffects.duration = (imbueEffects.duration || 0) + P(it, 'BonusAbilityDurationPercent') / 100;
      if (proc.imbue === 'spirit') imbueEffects.spirit = (imbueEffects.spirit || 0) + P(it, 'ImbuedTechPower');
      if (proc.imbue === 'range') imbueEffects.range = (imbueEffects.range || 0) + (P(it, 'TechRadiusMultiplier') || P(it, 'TechRangeMultiplier')) / 100;
    }
    // Sort imprégné : celui que tu as choisi, sinon automatiquement celui qui fait le plus de dégâts.
    let imbueIdx = imbueTarget;
    if (imbueIdx === null && Object.keys(imbueEffects).length) {
      const plain = hero.abilities.map((ab, k) => abilityDamage(ab, tiers[k] ?? 0, s, c, null));
      imbueIdx = plain.reduce((bi, a, k) => (a.raw > plain[bi].raw ? k : bi), 0);
    }
    const abilities = hero.abilities.map((ab, k) => abilityDamage(ab, tiers[k] ?? 0, s, c, imbueIdx === k ? imbueEffects : null));
    // Chance de toucher par sort : un rayon plus grand (imprégnation de portée) réduit les ratés : ratés ÷ (1 + rayon)².
    for (const [k, a] of abilities.entries()) {
      a.hit = c.abilityHit;
      if (k === imbueIdx && imbueEffects.range) a.hit = 1 - (1 - c.abilityHit) / Math.pow(1 + imbueEffects.range, 2);
      a.imbued = k === imbueIdx && Object.keys(imbueEffects).length > 0;
    }
    // --- contrôles (sorts + items) : la cible immobilisée ne riposte pas et se fait toucher plus facilement
    const ccHard = Math.min(c.T * 0.6, abilities.reduce((a, x) => a + x.casts * x.cc.hard, 0) * c.abilityHit + (s.ccHard || 0));
    const ccSleep = Math.min(c.T * 0.6, abilities.reduce((a, x) => a + x.casts * x.cc.sleep, 0) * c.abilityHit);
    let slowW = 0, slowT = 0;
    for (const x of abilities) if (x.cc.slowPct > 0) { const t = x.casts * x.cc.slowTime * c.abilityHit; slowT += t; slowW += t * x.cc.slowPct; }
    for (const sl of s.ccSlows || []) { slowT += sl.time; slowW += sl.time * sl.pct; }
    const slowFrac = Math.min(1, slowT / c.T), slowPctAvg = slowT > 0 ? slowW / slowT : 0;
    const hardFrac = ccHard / c.T, sleepFrac = ccSleep / c.T;
    const silenceFrac = Math.min(0.6, (s.ccSilence || 0) / c.T);
    const accuracy = Math.min(0.95, c.accuracy + (1 - c.accuracy) * Math.min(1, hardFrac * 0.8 + slowFrac * slowPctAvg * 0.5));
    const cc = { hard: ccHard, sleep: ccSleep, slowTime: slowT, slowPct: slowPctAvg, silence: s.ccSilence || 0, hardFrac, sleepFrac, slowFrac, silenceFrac, accuracy, accBonus: accuracy - c.accuracy };

    // --- arme
    const core = weaponCore(w, s.fireRatePct, s.clipPct, s.clipFlat, s.reloadPct);
    const baseBullet = w.bullet_damage + (pl.MODIFIER_VALUE_BASE_BULLET_DAMAGE_FROM_LEVEL || 0) * std;
    const weaponMult = 1 + s.weaponPct + invest.weapon.bonus / 100;
    const fall = c.dists.reduce((a, [d, wt]) => a + wt * falloffAt(w, d), 0);
    const crit = c.dists.reduce((a, [d, wt]) => a + wt * critAt(w, d), 0);
    const hsMult = 1 + c.headshot * (crit - 1);
    const bulletShred = stackMul(s.bulletShredList);
    const spiritShred = stackMul(s.spiritShredList);
    const bulletResEff = target.bulletRes - bulletShred;
    const spiritResEff = target.spiritRes - spiritShred;
    const allMult = 1 + s.allDmgPct;
    const bulletMult = (1 - bulletResEff) * allMult;
    const spiritAmpMult = (1 + s.spiritAmpPct) * allMult;
    const spiritMult = (1 - spiritResEff) * spiritAmpMult;
    const bulletHitDamage = baseBullet * weaponMult * fall;
    const perHit = bulletHitDamage * hsMult * bulletMult;

    const fired = ammoFired(core, c.T); // munitions tirées pendant le combat
    const period = core.magTime + core.reload;
    const reloadsInT = Math.floor(c.T / period) + ((c.T % period) > core.magTime ? 1 : 0);
    const shotsFired = fired / core.burst * core.burst; // un tir = une munition
    const hits = shotsFired * core.pellets * accuracy;
    const weaponDmg = hits * perHit;
    const shotsPerSec = core.ammoPerSec;
    const hitsPerSec = hits / c.T;
    const shotsHitPerSec = shotsFired * accuracy / c.T;
    const headshotsPerSec = shotsHitPerSec * c.headshot;
    const burstDps = core.ammoPerSec * core.pellets * perHit; // à 100 % de précision
    const sustainedDps = core.clip * core.pellets * perHit / (core.magTime + core.reload);

    const spiritRaw = abilities.reduce((a, x) => a + x.rawSpirit, 0);
    const abilityBulletRaw = abilities.reduce((a, x) => a + x.rawBullet, 0);
    const abilitySpiritDmg = abilities.reduce((a, x) => a + x.rawSpirit * x.hit, 0) * spiritMult;
    const abilityBulletDmg = abilities.reduce((a, x) => a + x.rawBullet * x.hit, 0) * bulletMult;
    const abilityDmg = abilitySpiritDmg + abilityBulletDmg;
    const abilityBarrier = abilities.reduce((a, x) => a + x.barrierTotal, 0);
    const totalCasts = abilities.reduce((a, x) => a + x.casts, 0);
    const ultCasts = abilities.filter((a) => a.isUlt).reduce((a, x) => a + x.casts, 0);

    // --- PV
    const baseHp = hero.start.max_health + (pl.MODIFIER_VALUE_BASE_HEALTH_FROM_LEVEL || 0) * std;
    const maxHp = (baseHp * (1 + s.baseHpPct + invest.vitality.bonus / 100) + s.hp) * (1 + s.maxHpPct);

    const f = {
      hitsPerSec, shotsHitPerSec, headshotsPerSec, shotsPerSec, pellets: core.pellets, clip: core.clip, magTime: core.magTime,
      bulletMult, spiritMult, spiritAmpMult, bulletHitDamage, baseBullet, procScale: hero.start.proc_build_up_rate_scale || 1, hitsTotal: hits, weaponDmg, totalDps: prevF ? prevF.totalDps : 0, healProcs: prevF ? prevF.healProcs : 0, charged: abilities.filter((a) => a.isCharged).map((a) => a.perCast), spiritPower: s.spiritTotal, targetHp: target.hp, myMaxHp: maxHp,
      spiritSources: abilities.filter((a) => a.rawSpirit > 0).length, firstSpiritAt: Math.min(1, c.T / 4), spiritHitsPerSec: totalCasts / c.T,
      abilityHits: abilities.map((a) => ({ raw: a.perCast, casts: a.casts })), spiritSourcesRaw: spiritRaw, totalCasts, ultCasts, spiritRaw,
    };

    // --- effets « après coup »
    const procs = [];
    let procBullet = 0, procSpirit = 0, heal = 0, barrier = 0, ehpBonus = 0;
    const activeIdx = new Map(items.filter((i) => i.active).map((i, k) => [i.cls, k]));
    for (const it of items) {
      if (!it.active) continue;
      const r = activeExtra(s, c, f, it, ACTIVE_USE[Math.min(2, activeIdx.get(it.cls))]);
      procSpirit += r.spirit; heal += r.heal; barrier += r.barrier;
      procs.push({ cls: it.cls, name: it.name + ' (actif)', bullet: 0, spirit: r.spirit, heal: r.heal, barrier: r.barrier, notes: activeIdx.get(it.cls) > 0 ? `${activeIdx.get(it.cls) + 1}e actif, utilisé moins souvent` : '' });
    }
    for (const it of items) {
      const proc = PROCS[it.cls];
      if (!proc || !proc.extra) continue;
      const r = proc.extra(s, c, f, it) || {};
      procBullet += r.bullet || 0; procSpirit += r.spirit || 0; heal += r.heal || 0; barrier += r.barrier || 0; ehpBonus += r.ehpBonus || 0;
      procs.push({ cls: it.cls, name: it.name, bullet: r.bullet || 0, spirit: r.spirit || 0, heal: r.heal || 0, barrier: r.barrier || 0, notes: r.notes || '' });
    }

    f.totalDps = (weaponDmg + abilityDmg + procBullet + procSpirit) / c.T;
    f.healProcs = heal;
    const totalBullet = weaponDmg + abilityBulletDmg + procBullet;
    const totalSpirit = abilitySpiritDmg + procSpirit;
    barrier += abilityBarrier;
    const total = totalBullet + totalSpirit;

    // --- survie sur la durée du combat
    const bulletRes = stackMul(s.bulletResList);
    const spiritRes = stackMul(s.spiritResList);
    let abilityHeal = 0;
    for (const x of abilities) {
      if (!x.casts) continue;
      const share = x.raw > 0 ? (x.rawSpirit * spiritMult + x.rawBullet * bulletMult) * c.abilityHit : 0;
      abilityHeal += x.casts * (x.heal.flat + x.heal.regen * Math.max(1, x.duration || 0)) + share * x.heal.fromDmg;
    }
    const lifesteal = totalBullet * s.bulletLs + totalSpirit * s.spiritLs;
    const regen = (hero.start.base_health_regen || 0) + s.regen;
    const healTotal = (heal + lifesteal + abilityHeal) * (1 + s.healAmpPct) + regen * c.T;
    const takenFactor = (c.incomingBullet * (1 - bulletRes) * (1 - (s.enemyFireRateSlow || 0)) + (1 - c.incomingBullet) * (1 - spiritRes) * (1 - (s.enemySpiritDmgReduction || 0)) * (1 - silenceFrac)) * (1 - s.enemyDmgReduction) * (1 - Math.min(0.7, hardFrac + sleepFrac * 0.5));
    const ehp = (maxHp + barrier + healTotal) / Math.max(0.05, takenFactor) + ehpBonus;
    const ttk = total > 0 ? target.hp / (total / c.T) : Infinity;

    return {
      hero: { id: hero.id, name: hero.name, img: hero.img }, ctx: c, target, f,
      stats: {
        level: lvl, maxHp, baseHp, bulletRes, spiritRes, regen, bulletLs: s.bulletLs, spiritLs: s.spiritLs,
        spirit: s.spiritTotal, weaponPct: s.weaponPct + invest.weapon.bonus / 100, fireRatePct: s.fireRatePct,
        clip: core.clip, reload: core.reload, magTime: core.magTime, reloadsInT, perBullet: baseBullet * weaponMult, baseBullet,
        burstDps, sustainedDps, falloff: fall, crit, cdr: stackMul(s.cdrList), durationPct: s.durationPct,
        bulletShred, spiritShred, spiritAmp: s.spiritAmpPct, moveSpeed: s.moveSpeed, sprint: s.sprint, stamina: s.stamina,
        statusRes: s.statusRes, meleeRes: s.meleeRes, allDmgPct: s.allDmgPct, enemyDmgReduction: s.enemyDmgReduction,
      },
      invest, cc, abilityHeal,
      weapon: { dmg: weaponDmg, hits, perHit, core },
      abilities,
      procs,
      totals: { ccTime: ccHard + ccSleep * 0.5, weapon: weaponDmg, abilities: abilityDmg, procBullet, procSpirit, bullet: totalBullet, spirit: totalSpirit, total, dps: total / c.T, ehp, heal: healTotal, barrier, ttk },
    };
  }

  // ---------------------------------------------------------------- prix, emplacements, classement
  function priceFor(item, owned) {
    const ownedComps = (item.components || []).filter((c) => owned.includes(c));
    const discount = ownedComps.reduce((a, c) => a + (idx.itemByCls.get(c)?.cost || 0), 0);
    return { price: Math.max(0, item.cost - discount), replaces: ownedComps };
  }

  // Phase de lane (environ les 3 premiers items) : ce n'est pas un duel à mort. On s'échange des tirs et
  // on farm. Donc les dégâts comptent plus, les PV moins (ils pèsent trop en % sur une petite barre de vie),
  // le farm compte (dégâts contre sbires et monstres) et on fait plus confiance aux choix des joueurs.
  // L'effet diminue avec le total investi et disparaît vers 4000 âmes.
  const LANE_END = 4000;
  const laneK = (nw) => clamp((LANE_END - nw) / (LANE_END - 800), 0, 1);
  function farmOf(it) {
    const p = it.props || {};
    return { weapon: (p.NonPlayerBonusWeaponPower?.v || 0) / 100, resist: (p.NonPlayerBulletResist?.v || 0) / 100 };
  }
  // Régénération : en lane, elle rend des PV entre deux échanges (environ 25 s), donc on reste plus
  // longtemps sans rentrer à la base. Comptée comme une part de PV en plus, à moitié.
  const LANE_GAP = 25;
  function regenOf(it) {
    let r = 0;
    for (const p of Object.values(it.props || {})) if (p.sec === 'innate' && (p.t === 'HEALTH_REGEN_PER_SECOND' || p.t === 'OUT_OF_COMBAT_HEALTH_REGEN')) r += p.v;
    return r;
  }
  function laneWeight(c, nw) { const k = laneK(nw); return c.weight + (Math.min(0.85, c.weight + 0.3) - c.weight) * k; }
  // Le farm d'un héros à sorts passe moins par l'arme (et les joueurs AP prennent rarement Monster Rounds).
  const FARM_BY_TYPE = { ad: 1, hybride: 0.6, ap: 0.3 };
  function laneScore(it, sc, c, nw, maxHp, dmgType) {
    const k = laneK(nw);
    if (!k) return { value: sc.value, k: 0, farm: 0, sustain: 0 };
    const wL = laneWeight(c, nw);
    const f = farmOf(it);
    const farm = k * (0.4 * f.weapon + 0.1 * f.resist) * (FARM_BY_TYPE[dmgType] ?? 1);
    const sustain = maxHp > 0 ? k * 0.5 * regenOf(it) * LANE_GAP / maxHp : 0;
    return { value: wL * sc.dDps + (1 - wL) * sc.dEhp + farm + sustain, k, farm, sustain };
  }
  const popFactor = (share, k) => 1 + k * Math.min(0.5, (share || 0) * 1.5);

  function score(before, after, weight) {
    const dDps = before.totals.total > 0 ? after.totals.total / before.totals.total - 1 : 0;
    const dEhp = before.totals.ehp > 0 ? after.totals.ehp / before.totals.ehp - 1 : 0;
    return { dDps, dEhp, value: weight * dDps + (1 - weight) * dEhp };
  }

  function explain(before, after) {
    const r = [];
    const pct = (a, b) => (b > 0 ? ((a / b - 1) * 100) : 0);
    const sb = before.stats, sa = after.stats;
    if (Math.abs(sa.weaponPct - sb.weaponPct) > 1e-6) r.push(`Dégâts d'arme ${fmtPct(sb.weaponPct)} → ${fmtPct(sa.weaponPct)}`);
    if (Math.abs(sa.fireRatePct - sb.fireRatePct) > 1e-6) r.push(`Cadence +${(sb.fireRatePct * 100).toFixed(0)} % → +${(sa.fireRatePct * 100).toFixed(0)} %`);
    if (sa.clip !== sb.clip) r.push(`Chargeur ${sb.clip} → ${sa.clip} balles`);
    if (Math.abs(sa.spirit - sb.spirit) > 0.05) r.push(`Puissance spirituelle ${sb.spirit.toFixed(0)} → ${sa.spirit.toFixed(0)}`);
    if (Math.abs(sa.maxHp - sb.maxHp) > 0.5) r.push(`PV ${sb.maxHp.toFixed(0)} → ${sa.maxHp.toFixed(0)}`);
    if (Math.abs(sa.bulletRes - sb.bulletRes) > 1e-4) r.push(`Résistance balles ${(sb.bulletRes * 100).toFixed(0)} % → ${(sa.bulletRes * 100).toFixed(0)} %`);
    if (Math.abs(sa.spiritRes - sb.spiritRes) > 1e-4) r.push(`Résistance spirit ${(sb.spiritRes * 100).toFixed(0)} % → ${(sa.spiritRes * 100).toFixed(0)} %`);
    if (Math.abs(sa.bulletShred - sb.bulletShred) > 1e-4) r.push(`Armure balles de la cible −${(sa.bulletShred * 100).toFixed(0)} % (moyenne)`);
    if (Math.abs(sa.spiritShred - sb.spiritShred) > 1e-4) r.push(`Résistance spirit de la cible −${(sa.spiritShred * 100).toFixed(0)} % (moyenne)`);
    if (Math.abs(sa.cdr - sb.cdr) > 1e-4) r.push(`Temps de recharge −${(sa.cdr * 100).toFixed(0)} %`);
    for (const slot of ['weapon', 'vitality', 'spirit']) {
      if (after.invest[slot].bonus !== before.invest[slot].bonus) r.push(`Bonus d'investissement ${SLOT_FR[slot]} : ${before.invest[slot].bonus} → ${after.invest[slot].bonus}${slot === 'spirit' ? ' spirit' : ' %'}`);
    }
    after.abilities.forEach((a, k) => {
      const b = before.abilities[k];
      if (!b || !(a.raw > 0 || b.raw > 0)) return;
      if (Math.abs(a.raw - b.raw) < 0.5 && a.casts === b.casts) return;
      const why = [];
      if (Math.abs(a.perCast - b.perCast) > 0.5) why.push(`${b.perCast.toFixed(0)} → ${a.perCast.toFixed(0)} par lancer`);
      if (a.casts !== b.casts) why.push(`${b.casts} → ${a.casts} lancers en ${after.ctx.T} s (recharge ${b.cdEff.toFixed(1)} → ${a.cdEff.toFixed(1)} s)`);
      r.push(`${a.name} : ${pct(a.raw, b.raw) >= 0 ? '+' : ''}${pct(a.raw, b.raw).toFixed(0)} % (${why.join(', ')})`);
    });
    for (const p of after.procs) {
      const d = p.bullet + p.spirit;
      if (d > 0.5) r.push(`${p.name} : +${d.toFixed(0)} dégâts en ${after.ctx.T} s${p.notes ? ' (' + p.notes + ')' : ''}`);
      if (p.heal > 0.5) r.push(`${p.name} : +${p.heal.toFixed(0)} soins`);
      if (p.barrier > 0.5) r.push(`${p.name} : barrière de ${p.barrier.toFixed(0)}`);
    }
    return r;
  }
  // Raisons principales, en clair, triées par importance : [{ text, weight }].
  function story(before, after) {
    const T = after.ctx.T, sb = before.stats, sa = after.stats, out = [];
    const n0 = (x) => Math.round(x);
    // arme
    const dW = after.totals.weapon - before.totals.weapon;
    if (Math.abs(dW) >= 1) {
      const why = [];
      if (Math.abs(sa.weaponPct - sb.weaponPct) > 1e-6) why.push(`dégâts d'arme ${fmtPct(sb.weaponPct)} → ${fmtPct(sa.weaponPct)}`);
      if (Math.abs(sa.fireRatePct - sb.fireRatePct) > 1e-6) why.push(`cadence ${fmtPct(sb.fireRatePct)} → ${fmtPct(sa.fireRatePct)}`);
      if (sa.clip !== sb.clip) why.push(`chargeur ${sb.clip} → ${sa.clip} balles`);
      if (sa.reloadsInT !== sb.reloadsInT) why.push(sa.reloadsInT < sb.reloadsInT ? (sa.reloadsInT === 0 ? `plus besoin de recharger en ${T} s` : `${sb.reloadsInT} → ${sa.reloadsInT} rechargements en ${T} s`) : `${sa.reloadsInT} rechargements en ${T} s`);
      if (sa.bulletShred - sb.bulletShred > 1e-4) why.push(`armure balles de la cible −${(sa.bulletShred * 100).toFixed(0)} %`);
      if (Math.abs(sa.allDmgPct - sb.allDmgPct) > 1e-6) why.push(`tous les dégâts ${fmtPct(sa.allDmgPct)}`);
      out.push({ weight: Math.abs(dW), text: `Arme ${dW > 0 ? '+' : ''}${n0(dW)} dégâts en ${T} s${why.length ? ' : ' + why.join(', ') : ''}` });
    }
    // sorts
    after.abilities.forEach((a, k) => {
      const b = before.abilities[k];
      const d = (a.raw * a.hit - b.raw * b.hit) * (1 - after.target.spiritRes + after.stats.spiritShred);
      if (Math.abs(a.raw - b.raw) < 1 && Math.abs(a.hit - b.hit) < 0.005) return;
      const why = [];
      const byWeapon = a.lines.some((l) => l.statL && l.statL.includes('arme'));
      if (byWeapon && Math.abs(sa.weaponPct - sb.weaponPct) > 1e-6) why.push(`monte avec les dégâts d'arme (${fmtPct(sb.weaponPct)} → ${fmtPct(sa.weaponPct)})`);
      else if (Math.abs(a.spirit - b.spirit) > 0.05) why.push(`spirit ${n0(b.spirit)} → ${n0(a.spirit)}`);
      if (Math.abs(a.perCast - b.perCast) > 0.5) why.push(`${n0(b.perCast)} → ${n0(a.perCast)} par lancer`);
      if (a.casts !== b.casts) why.push(`${b.casts} → ${a.casts} lancers (recharge ${b.cdEff.toFixed(1)} → ${a.cdEff.toFixed(1)} s)`);
      if (a.hit - b.hit > 0.005) why.push(`touche ${Math.round(b.hit * 100)} → ${Math.round(a.hit * 100)} % du temps (zone plus grande)`);
      out.push({ weight: Math.abs(d), text: `${a.name} ${d >= 0 ? '+' : ''}${n0(d)} dégâts : ${why.join(', ')}` });
    });
    // effets d'items
    for (const p of after.procs) {
      const pb = before.procs.find((q) => q.cls === p.cls);
      const d = (p.bullet + p.spirit) - (pb ? pb.bullet + pb.spirit : 0);
      if (d >= 1) out.push({ weight: d, text: `${p.name} : +${n0(d)} dégâts en ${T} s${p.notes ? ' (' + p.notes + ')' : ''}` });
    }
    const dSpiritAll = (after.totals.spirit - before.totals.spirit) - out.filter((o) => o.kind === 'spirit').reduce((a, o) => a + o.weight, 0);
    if (sa.spiritShred - sb.spiritShred > 1e-4) out.push({ weight: Math.max(1, dSpiritAll / 2), text: `Résistance spirit de la cible −${(sa.spiritShred * 100).toFixed(0)} %` });
    // survie
    const dE = after.totals.ehp - before.totals.ehp;
    if (Math.abs(dE) >= 1) {
      const why = [];
      if (Math.abs(sa.maxHp - sb.maxHp) > 0.5) why.push(`PV ${n0(sb.maxHp)} → ${n0(sa.maxHp)}`);
      if (Math.abs(sa.bulletRes - sb.bulletRes) > 1e-4) why.push(`résistance balles ${(sb.bulletRes * 100).toFixed(0)} → ${(sa.bulletRes * 100).toFixed(0)} %`);
      if (Math.abs(sa.spiritRes - sb.spiritRes) > 1e-4) why.push(`résistance spirit ${(sb.spiritRes * 100).toFixed(0)} → ${(sa.spiritRes * 100).toFixed(0)} %`);
      if (after.totals.barrier - before.totals.barrier > 0.5) why.push(`barrière ${n0(after.totals.barrier - before.totals.barrier)}`);
      const dh = after.totals.heal - before.totals.heal;
      if (Math.abs(dh) > 0.5) why.push(`${dh > 0 ? '+' : ''}${n0(dh)} soins en ${T} s`);
      if (Math.abs(sa.enemyDmgReduction - sb.enemyDmgReduction) > 1e-4) why.push(`la cible fait −${(sa.enemyDmgReduction * 100).toFixed(0)} % de dégâts`);
      // le poids de la survie est ramené à l'échelle des dégâts via les pourcentages
      const w = before.totals.ehp > 0 && before.totals.total > 0 ? Math.abs(dE) / before.totals.ehp * before.totals.total : Math.abs(dE);
      out.push({ weight: w, text: `Survie ${dE > 0 ? '+' : ''}${n0(dE)} PV effectifs${why.length ? ' : ' + why.join(', ') : ''}` });
    }
    const ca = after.cc, cb = before.cc;
    const dHard = (ca.hard + ca.sleep * 0.5) - (cb.hard + cb.sleep * 0.5);
    if (Math.abs(dHard) > 0.05) out.push({ weight: Math.abs(dHard) / T * before.totals.total, text: `Contrôle ${dHard > 0 ? '+' : ''}${dHard.toFixed(1)} s (étourdi, immobilisé ou endormi) : la cible riposte moins et se fait toucher plus` });
    if (ca.slowTime - cb.slowTime > 0.2) out.push({ weight: 0.2 * (ca.slowTime - cb.slowTime) / T * before.totals.total, text: `Ralentissement +${(ca.slowTime - cb.slowTime).toFixed(1)} s : la cible se fait toucher plus` });
    if (ca.silence - cb.silence > 0.1) out.push({ weight: 0.3 * (ca.silence - cb.silence) / T * before.totals.total, text: `Silence ${(ca.silence).toFixed(1)} s : la cible ne lance plus de sorts` });
    const dAH = after.abilityHeal - before.abilityHeal;
    if (dAH > 1) out.push({ weight: dAH / Math.max(1, before.totals.ehp) * before.totals.total, text: `Soins des sorts +${n0(dAH)} en ${T} s` });
    for (const slot of ['weapon', 'vitality', 'spirit']) {
      if (after.invest[slot].bonus !== before.invest[slot].bonus) out.push({ weight: 0.1, text: `Débloque le bonus d'investissement ${SLOT_FR[slot]} (${after.invest[slot].bonus}${slot === 'spirit' ? ' spirit' : ' %'})` });
    }
    return out.sort((a, b) => b.weight - a.weight).map((o) => o.text);
  }
  const SLOT_FR = { weapon: 'arme', vitality: 'vitalité', spirit: 'spirit' };
  const fmtPct = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(0)} %`;

  function rank(state, ctxIn) {
    const c = resolveCtx(ctxIn, state.heroId);
    const owned = state.items || [];
    const before = compute(state, c);
    const slotsUsed = owned.length;
    const free = c.maxSlots - slotsUsed;
    const perSlot = free <= 2;
    const res = [];
    for (const it of G.items) {
      if (it.legendary || owned.includes(it.cls)) continue;
      // déjà amélioré au-dessus ?
      if ((idx.upgradeOf.get(it.cls) || []).some((u) => owned.includes(u))) continue;
      const { price, replaces } = priceFor(it, owned);
      const after = compute({ ...state, items: [...owned.filter((x) => !replaces.includes(x)), it.cls], netWorth: before.netWorth }, c);
      const sc = score(before, after, c.weight);
      const extraSlot = replaces.length ? 0 : 1;
      const wait = price > (state.souls || 0) ? (price - (state.souls || 0)) / c.soulsPerMin : 0;
      res.push({
        cls: it.cls, name: it.name, img: it.img, slot: it.slot, tier: it.tier, cost: it.cost, price, replaces, extraSlot,
        affordable: price <= (state.souls || 0), wait, fits: extraSlot === 0 || free > 0,
        dDps: sc.dDps, dEhp: sc.dEhp, value: sc.value, perK: price > 0 ? sc.value / (price / 1000) : sc.value * 10,
        status: itemStatus(it), reasons: explain(before, after), story: story(before, after), dmgGain: after.totals.total - before.totals.total, ehpGain: after.totals.ehp - before.totals.ehp,
        abilityDelta: after.abilities.map((a, k) => ({ name: a.name, before: before.abilities[k].raw, after: a.raw })),
      });
    }
    const key = perSlot ? 'value' : 'perK';
    res.sort((a, b) => b[key] - a[key]);
    return { before, list: res, mode: perSlot ? 'slot' : 'soul', free };
  }

  // Ordre d'achat conseillé : on achète le meilleur item, on recommence, etc.
  // Les items chers sont pénalisés par le temps qu'il faut pour les payer (tempo).
  // Le coût d'un emplacement augmente avec la partie (la moitié d'un item moyen), pour ne pas remplir
  // le build de petits items. Quand tout est plein, on revend l'item qui rapporte le moins.
  // Type de dégâts du build : quels arbres d'items sont autorisés. Le profil de combat (Bruiser, Tank…)
  // décide de la priorité dégâts/survie ; ici on choisit seulement arme, spirit ou les deux.
  const STYLES = {
    ad: { label: 'Arme (AD)', slots: ['weapon', 'vitality'] },
    ap: { label: 'Spirit (AP)', slots: ['spirit', 'vitality'] },
    hybride: { label: 'Hybride', slots: null },
  };
  let dmgCache = null;
  function autoDamageType(heroId) {
    if (!dmgCache) {
      dmgCache = new Map();
      for (const r of heroProfiles(15000, { profile: 'none' })) dmgCache.set(r.id, r.style === 'Arme (AD)' ? 'ad' : r.style === 'Spirit (AP)' ? 'ap' : 'hybride');
    }
    return dmgCache.get(heroId) || 'hybride';
  }
  function buildPath(state, ctxIn, opts = {}) {
    const dmgKey = !opts.style || opts.style === 'auto' ? autoDamageType(state.heroId) : opts.style;
    const c = resolveCtx(ctxIn, state.heroId);
    const arch = ARCHETYPES[c.archetype] || {};
    const style = { ...(STYLES[dmgKey] || STYLES.hybride), minVit: arch.minVit || 0 };
    const maxSteps = opts.steps || 12;
    const cap = opts.maxNetWorth || 50000;
    let items = [...(state.items || [])];
    const spent0 = items.reduce((a, cls) => a + (idx.itemByCls.get(cls)?.cost || 0), 0);
    let netWorth = Math.max(spent0, 800);
    let cumul = 0;
    const steps = [];
    for (let n = 0; n < maxSteps && netWorth < cap && !(opts.budget && cumul >= opts.budget); n++) {
      const cur = { ...state, items, netWorth };
      const before = compute(cur, c);
      const free = c.maxSlots - items.length;
      const slotPrice = 0.5 * netWorth / c.maxSlots;
      // si plein : l'item possédé dont la perte coûte le moins
      let sell = null;
      if (free <= 0) {
        let best = Infinity;
        for (const o of items) {
          const after = compute({ ...cur, items: items.filter((x) => x !== o) }, c);
          const loss = -score(before, after, c.weight).value;
          if (loss < best) { best = loss; sell = o; }
        }
      }
      let pick = null;
      const baseCache = new Map();
      // Bruiser : au moins une part minimale d'âmes en vitalité
      const popPath = laneK(netWorth) > 0 ? new Map(popularFor(state.heroId, Math.max(0.5, (netWorth + 800) / c.soulsPerMin), 80).map((p) => [p.item.cls, p.share])) : new Map();
      const vitSpent = items.reduce((a, x) => a + (idx.itemByCls.get(x)?.slot === 'vitality' ? idx.itemByCls.get(x).cost : 0), 0);
      // (pas pendant les 2 premiers items de lane : on y prend d'abord dégâts et farm)
      const needVit = style.minVit && laneK(netWorth) <= 0.5 && vitSpent < style.minVit * netWorth;
      for (const it of G.items) {
        if (it.legendary || items.includes(it.cls)) continue;
        if (style.slots && !style.slots.includes(it.slot)) continue;
        if (needVit && it.slot !== 'vitality') continue;
        if ((idx.upgradeOf.get(it.cls) || []).some((u) => items.includes(u))) continue;
        const { price, replaces } = priceFor(it, items);
        const needSlot = replaces.length === 0;
        if (needSlot && free <= 0 && !sell) continue;
        const sold = needSlot && free <= 0 ? sell : null;
        // revendre pour racheter moins cher ou au même prix ne sert à rien (on perd la moitié)
        if (sold && it.cost <= (idx.itemByCls.get(sold)?.cost || 0)) continue;
        const nextItems = [...items.filter((x) => !replaces.includes(x) && x !== sold), it.cls];
        const nw = netWorth + price;
        const after = compute({ ...state, items: nextItems, netWorth: nw }, c);
        if (!baseCache.has(nw)) baseCache.set(nw, compute({ ...cur, netWorth: nw }, c));
        const base = baseCache.get(nw); // même niveau : on ne compte que l'item
        const sc = score(base, after, c.weight);
        const refund = sold ? Math.floor((idx.itemByCls.get(sold)?.cost || 0) / 2) : 0;
        const cost = Math.max(1, price - refund) + (needSlot && free > 0 ? slotPrice : 0);
        // Tempo : un item moins cher arrive plus tôt, donc il rapporte plus longtemps. On pénalise le
        // temps d'attente par rapport à l'horizon de la partie (au moins 4000 âmes, ou ce que tu as déjà).
        const tempo = 1 / (1 + price / Math.max(4000, netWorth));
        const ls = laneScore(it, sc, c, netWorth, before.stats.maxHp, dmgKey);
        const v = ls.value / (cost / 1000) * tempo * popFactor(popPath.get(it.cls), ls.k);
        if (ls.value > 0 && (!pick || v > pick.v)) pick = { it, price, replaces, sold, refund, after, base, sc, v, nextItems };
      }
      if (!pick) break;
      cumul += pick.price - pick.refund;
      netWorth += pick.price;
      items = pick.nextItems;
      steps.push({
        n: n + 1, cls: pick.it.cls, name: pick.it.name, img: pick.it.img, slot: pick.it.slot, price: pick.price, cost: pick.it.cost,
        replaces: pick.replaces, sell: pick.sold, sellName: pick.sold ? idx.itemByCls.get(pick.sold).name : null, refund: pick.refund,
        cumul, netWorth, dDps: pick.sc.dDps, dEhp: pick.sc.dEhp, story: story(pick.base, pick.after), status: itemStatus(pick.it),
        affordableNow: cumul <= (state.souls || 0),
      });
    }
    if (opts.withFinal) steps.final = compute({ ...state, items, netWorth }, ctxIn);
    return steps;
  }

  // Compare les styles de build au même nombre d'âmes (dégâts et survie à la fin de chaque ordre).
  function compareStyles(state, ctxIn, budget = 20000) {
    return Object.entries(STYLES).map(([key, st]) => {
      // même profil de combat pour tous : seul le type de dégâts change
      const path = buildPath(state, ctxIn, { style: key, steps: 30, budget, withFinal: true });
      const f = path.final;
      return { key, label: st.label, path, souls: path.length ? path[path.length - 1].cumul : 0, total: f ? f.totals.total : 0, ehp: f ? f.totals.ehp : 0, ttk: f ? f.totals.ttk : Infinity, T: f ? f.ctx.T : 0, cc: f ? f.totals.ccTime : 0, slow: f ? f.cc.slowTime : 0, heal: f ? f.totals.heal : 0,
        // puissance en duel : un duel est gagné par celui qui a le plus grand produit dégâts × PV effectifs
        duel: f ? f.totals.dps * f.totals.ehp : 0 };
    });
  }

  // Ce que le score ne compte pas (farm, lane, déplacement…) mais qui explique souvent un achat.
  const OFF_SCORE = {
    WEAPON_DAMAGE_TO_NPC_INCREASE: (v) => `+${v} % de dégâts d'arme sur les monstres et sbires : tu farmes plus vite`,
    BULLET_RESIST_NON_HERO: (v) => `+${v} % de résistance aux balles des monstres et sbires : tu tiens mieux en lane`,
    OUT_OF_COMBAT_HEALTH_REGEN: (v) => `+${v} PV/s de régénération hors combat : tu restes plus longtemps en lane`,
    MOVEMENT_SPEED_MAX: (v) => `+${v} m/s de vitesse de déplacement`,
    SPRINT_SPEED_BONUS: (v) => `+${v} m/s de vitesse de sprint`,
    STAMINA: (v) => `+${v} d'endurance (dashs)`,
    TECH_RANGE_PERCENT: (v) => `+${v} % de portée des sorts`,
    BONUS_BULLET_SPEED_PERCENT: (v) => `+${v} % de vitesse des balles : plus facile de toucher de loin`,
    STATUS_RESISTANCE: (v) => `+${v} % de résistance aux effets négatifs`,
    MELEE_RESIST: (v) => `+${v} % de résistance à la mêlée`,
  };
  function offScore(item) {
    const out = [];
    for (const p of Object.values(item.props)) if (p.sec === 'innate' && p.t && OFF_SCORE[p.t] && p.v) out.push(OFF_SCORE[p.t](String(p.v).replace('.', ',')));
    const proc = PROCS[item.cls];
    if (proc && (proc.util || proc.melee) && proc.note) out.push(proc.note.replace(/\.$/, '') + ' (non compté)');
    return out;
  }

  // Résumé lisible des stats d'un item (stats permanentes).
  const STAT_FR = {
    HEALTH_MAX: (v) => `+${v} PV`, BASE_HEALTH_PERCENT: (v) => `+${v} % de PV de base`, WEAPON_DAMAGE_INCREASE: (v) => `+${v} % dégâts d'arme`,
    FIRE_RATE: (v) => `+${v} % cadence de tir`, AMMO_CLIP_SIZE_PERCENT: (v) => `+${v} % de balles par chargeur`, TECH_POWER: (v) => `+${v} spirit`,
    TECH_POWER_PERCENT: (v) => `+${v} % de spirit`, TECH_RESIST: (v) => `+${v} % résistance spirit`, BULLET_ARMOR_DAMAGE_RESIST: (v) => `+${v} % résistance balles`,
    HEALTH_REGEN_PER_SECOND: (v) => `+${v} PV/s de régénération`, BULLET_LIFESTEAL: (v) => `+${v} % vol de vie (balles)`, TECH_LIFESTEAL: (v) => `+${v} % vol de vie (spirit)`,
    COOLDOWN_REDUCTION_PERCENTAGE: (v) => `−${v} % de temps de recharge`, BONUS_ABILITY_DURATION_PERCENTAGE: (v) => `+${v} % de durée des sorts`,
    BONUS_ABILITY_CHARGES: (v) => `+${v} charge aux sorts à charges`, MELEE_DAMAGE_INCREASE: (v) => `+${v} % dégâts de mêlée`, BARRIER_HEALTH: (v) => `barrière de ${v}`,
  };
  function itemSummary(item) {
    const out = [];
    for (const p of Object.values(item.props)) if (p.sec === 'innate' && p.t && STAT_FR[p.t] && p.v) out.push(STAT_FR[p.t](String(p.v).replace('.', ',')));
    return out.concat(offScore(item).filter((x) => !/non compté/.test(x)));
  }

  // Héros qui jouent beaucoup en mêlée (part des âmes mises dans des items de mêlée par les joueurs).
  const MELEE_ITEMS = new Set(['upgrade_melee_charge', 'upgrade_crushing_fists', 'upgrade_lifestrike_gauntlets', 'upgrade_boxing_glove', 'upgrade_spirit_snatch', 'upgrade_acolytes_glove']);
  let meleeHeroesCache = null;
  function meleeHeroes() {
    if (meleeHeroesCache) return meleeHeroesCache;
    const out = [];
    const pop = G.popular;
    if (pop && pop.windows) for (const h of G.heroes) {
      let tot = 0, m = 0;
      for (const w of pop.windows) { const hw = heroWindow(w, h.id); if (!hw) continue; for (const r of hw.rows) { const it = itemById(r.id); if (!it) continue; const v = (r.n || r.share) * it.cost; tot += v; if (MELEE_ITEMS.has(it.cls)) m += v; } }
      if (tot && m / tot >= 0.1) out.push({ id: h.id, name: h.name, share: m / tot });
    }
    return (meleeHeroesCache = out.sort((a, b) => b.share - a.share));
  }
  // Items de contre : leur valeur dépend surtout de l'équipe d'en face.
  function counterInfo(item) {
    const names = () => meleeHeroes().map((h) => h.name).join(', ');
    if (item.cls === 'upgrade_melee_rebuttal') return `Item de contre : la parade renvoie et soigne les coups de mêlée. Il vaut surtout contre les héros qui frappent au corps à corps (${names()}). Le calcul ne compte pas la parade : son classement ne veut pas dire grand-chose ici.`;
    if (item.cls === 'upgrade_counterspell') return 'Item de contre : la parade bloque un sort ennemi. Il vaut surtout contre les héros à gros sorts. Le calcul ne compte pas la parade.';
    if (Object.values(item.props).some((p) => p.sec === 'innate' && p.t === 'MELEE_RESIST' && p.v >= 15) && !PROCS[item.cls]?.melee) return `Sa résistance à la mêlée vaut surtout contre les héros qui frappent au corps à corps (${names()}).`;
    const anti = Object.values(item.props).some((p) => /HEAL_AMP_RECEIVE/.test(p.t || '') && p.v < 0) || Object.keys(item.props).includes('HealAmpReceivePenaltyPercent');
    if (anti) return 'Anti-soin : réduit les soins de la cible. Il vaut surtout contre les héros qui se soignent beaucoup ou les builds vol de vie. Le calcul ne compte pas encore cet effet.';
    return null;
  }

  // Avis sur les items : on croise ce que font les joueurs (achats, victoires) et ce que dit le calcul.
  function playerInsights(stateIn, ctxIn, minute = null) {
    const spent = (stateIn.items || []).reduce((a, cls) => a + (idx.itemByCls.get(cls)?.cost || 0), 0);
    const c0 = resolveCtx(ctxIn, stateIn.heroId);
    const nw = minute === null ? Math.max(spent + 800, (stateIn.souls || 0) + spent) : Math.max(spent + 800, minute * c0.soulsPerMin);
    const rk = rank({ ...stateIn, netWorth: nw, souls: Infinity }, ctxIn);
    const modelPos = new Map(rk.list.map((x, k) => [x.cls, { pos: k + 1, x }]));
    const wr = itemWinRates(stateIn.heroId, minute);
    if (!wr.rows.length) return { rows: [], base: null };
    const totalN = wr.rows.reduce((a, r) => a + r.n, 0);
    const shares = wr.rows.map((r) => r.n / totalN).sort((a, b) => b - a);
    const topShare = shares[Math.min(4, shares.length - 1)] || 0; // 5e item le plus acheté
    const medShare = shares[Math.floor(shares.length / 2)] || 0;
    const nModel = rk.list.length;
    const rows = wr.rows.filter((r) => r.n >= 500).map((r) => {
      const it = r.item;
      const share = r.n / totalN;
      const m = modelPos.get(it.cls);
      const pos = m ? m.pos : null;
      const owned = (stateIn.items || []).includes(it.cls);
      const dpts = r.delta * 100;
      const good = r.reliable && dpts >= 1.5, bad = r.reliable && dpts <= -1.5;
      const popular = share >= topShare, rare = share <= medShare;
      const modelLikes = pos !== null && pos <= Math.max(10, nModel * 0.12), modelHates = pos !== null && pos >= nModel * 0.6;
      let v;
      const pts = `${Math.abs(dpts).toFixed(1).replace('.', ',')} points`;
      if (good && rare) v = { code: 'pepite', label: 'Pépite', text: `Peu de joueurs le prennent, mais ceux qui le prennent gagnent plus souvent (${pts} de plus que la moyenne).${modelLikes ? ' Le calcul le trouve bon aussi. À essayer.' : ` Le calcul le classe seulement ${pos}e : il rate sûrement une partie de ce qu'il apporte. À essayer.`}` };
      else if (bad && popular) v = { code: 'piege', label: 'Piège ?', text: `Beaucoup de joueurs le prennent, mais ils gagnent moins souvent (${pts} de moins que la moyenne). Acheté par habitude, ou quand la partie va déjà mal.` };
      else if (good && popular) v = { code: 'sur', label: 'Valeur sûre', text: `Beaucoup de joueurs le prennent et ils gagnent plus souvent (${pts} de plus). Bon choix.` };
      else if (modelLikes && !popular && !bad) v = { code: 'papier', label: 'Bon sur le papier', text: `Le calcul le classe ${pos}e sur ${nModel}, mais peu de joueurs le prennent. Soit c'est une bonne idée que peu de gens ont, soit il a un défaut que le calcul ne voit pas.` };
      else if (popular && modelHates) v = { code: 'joueurs', label: 'Les joueurs l\'aiment', text: `Beaucoup de joueurs le prennent alors que le calcul le classe loin (${pos}e). Son intérêt est ailleurs : farm, lane, déplacement ou effet actif.` };
      else if (bad) v = { code: 'faible', label: 'Plutôt faible', text: `Ceux qui le prennent gagnent moins souvent (${pts} de moins que la moyenne).` };
      else if (good) v = { code: 'bon', label: 'Plutôt bon', text: `Ceux qui le prennent gagnent plus souvent (${pts} de plus que la moyenne).` };
      else v = { code: 'neutre', label: 'Neutre', text: 'Ceux qui le prennent ne gagnent ni plus ni moins que les autres.' };
      const ctr = counterInfo(it);
      if (ctr && (v.code === 'papier' || v.code === 'neutre' || v.code === 'faible' || v.code === 'bon')) v = { code: 'contre', label: 'Item de contre', text: ctr };
      return {
        item: it, n: r.n, share, wr: r.wr, delta: r.delta, reliable: r.reliable, sold: r.sold, pos, nModel, owned,
        dDps: m ? m.x.dDps : 0, dEhp: m ? m.x.dEhp : 0, story: m ? m.x.story : [], price: m ? m.x.price : it.cost,
        summary: itemSummary(it), status: itemStatus(it), verdict: v, counter: ctr,
      };
    });
    return { rows, base: wr.base, nw };
  }

  // Même prix, autre choix : pour un item cher, que donneraient plusieurs items moins chers au même budget ?
  // (meilleure combinaison trouvée pas à pas : le meilleur item moins cher, puis le meilleur qui va avec.)
  function bundleAlternative(state, ctxIn, cls, rkIn) {
    const it = idx.itemByCls.get(cls);
    if (!it) return null;
    const rk = rkIn || rank(state, ctxIn);
    const c = rk.before.ctx;
    const target = rk.list.find((x) => x.cls === cls);
    if (!target) return null;
    const budget = target.price;
    const cheaper = rk.list.filter((x) => x.cls !== cls && x.price > 0 && x.price < budget && x.value > 0);
    if (!cheaper.length) return null;
    const free = c.maxSlots - (state.items || []).length;
    const picked = [];
    let left = budget, items = [...(state.items || [])];
    let cur = rk.before;
    for (let k = 0; k < 3 && left > 0; k++) {
      const pool = cheaper.filter((x) => x.price <= left && !picked.some((p) => p.cls === x.cls) && !items.includes(x.cls)).sort((a, b) => b.value - a.value).slice(0, 12);
      let best = null;
      for (const x of pool) {
        const { price, replaces } = priceFor(idx.itemByCls.get(x.cls), items);
        if (price > left) continue;
        const next = [...items.filter((y) => !replaces.includes(y)), x.cls];
        if (next.length > c.maxSlots) continue;
        const after = compute({ ...state, items: next, netWorth: rk.before.netWorth }, ctxIn);
        const sc = score(cur, after, c.weight);
        if (!best || sc.value > best.sc.value) best = { x, price, next, after, sc };
      }
      if (!best) break;
      picked.push({ cls: best.x.cls, name: best.x.name, price: best.price });
      items = best.next; left -= best.price; cur = best.after;
    }
    if (picked.length < 2) return null; // un seul item moins cher : rien à comparer
    const total = score(rk.before, cur, c.weight);
    const slotsUsed = items.length - (state.items || []).length;
    return { items: picked, spent: budget - left, dDps: total.dDps, dEhp: total.dEhp, value: total.value, slots: slotsUsed, target: { dDps: target.dDps, dEhp: target.dEhp, value: target.value, slots: target.extraSlot }, better: total.value > target.value, free };
  }
  function bundleSentence(b, name) {
    const p = (x) => `${x >= 0 ? '+' : ''}${Math.round(x * 100)} %`;
    const list = b.items.map((x) => x.name).join(' + ');
    const slots = b.slots > 1 ? `, mais ${b.slots} emplacements au lieu de ${b.target.slots || 1}` : '';
    return b.better
      ? { con: `Pour le même prix, ${list} rapportent plus au total (selon ta priorité dégâts/survie) : dégâts ${p(b.dDps)}, survie ${p(b.dEhp)} (contre ${p(b.target.dDps)} / ${p(b.target.dEhp)})${slots}.` }
      : { pro: `Pour le même prix, il rapporte plus que ${b.items.length} items moins chers (meilleure combinaison : ${list}, dégâts ${p(b.dDps)}, survie ${p(b.dEhp)}).` };
  }

  // Atelier « item par item » : pour la prochaine étape, quelques options contrastées, avec pour chacune
  // ce qu'elle apporte, ses points faibles, et la comparaison avec le meilleur rapport.
  function stepOptions(stateIn, ctxIn, opts = {}) {
    // On réfléchit à l'achat suivant, étape par étape : le moment de la partie vient des items déjà
    // choisis (plus de quoi payer un petit item), pas des âmes en poche.
    const spent = (stateIn.items || []).reduce((a, cls) => a + (idx.itemByCls.get(cls)?.cost || 0), 0);
    const state = { ...stateIn, netWorth: spent + 800, souls: Infinity };
    const rk = rank(state, ctxIn);
    const c = rk.before.ctx;
    const nw = rk.before.netWorth;
    const owned = state.items || [];
    const free = c.maxSlots - owned.length;
    const tempo = (x) => 1 / (1 + x.price / Math.max(4000, nw));
    const minute0 = Math.max(0.5, nw / c.soulsPerMin);
    const wr0 = new Map(itemWinRates(state.heroId, minute0).rows.map((r) => [r.id, r]));
    // Recommandation = gain calculé × tempo × ce que montrent les victoires des joueurs (si l'écart est fiable :
    // +1 point de victoire = +4 % de score, plafonné à ±40 %).
    const wrFactor = (x) => { const r = wr0.get(idx.itemByCls.get(x.cls)?.id); return r && r.reliable ? 1 + clamp(r.delta * 4, -0.4, 0.4) : 1; };
    const lk = laneK(nw);
    const popNow = new Map(popularFor(state.heroId, minute0, 80).map((p) => [p.item.cls, p.share]));
    // Type de dégâts du héros (d'après les joueurs) : un item de l'autre arbre (arme pour un héros à sorts,
    // spirit pour un héros à l'arme) perd 20 %, sauf si les joueurs le prennent souvent à ce moment.
    const dmgType0 = autoDamageType(state.heroId);
    const offType = (x) => (dmgType0 === 'ap' && x.slot === 'weapon') || (dmgType0 === 'ad' && x.slot === 'spirit');
    const styleFactor = (x) => (offType(x) && !((popNow.get(x.cls) || 0) >= 0.05) ? 0.8 : 1);
    const all = rk.list.filter((x) => x.fits && x.value > -0.5).map((x) => {
      const ls = laneScore(idx.itemByCls.get(x.cls), x, c, nw, rk.before.stats.maxHp, dmgType0);
      const perK = x.price > 0 ? ls.value / (x.price / 1000) : ls.value * 10;
      return { ...x, farm: ls.farm, ts: perK * tempo(x) * wrFactor(x) * popFactor(popNow.get(x.cls), lk) * styleFactor(x) };
    });
    // Tempo : on ne propose pas un item qui coûte plus que la moitié de ce que tu as déjà investi
    // (au début : seulement des items à 800, ou une amélioration à prix réduit).
    const cap = Math.max(800, Math.floor(nw / 2));
    const L = all.filter((x) => x.price <= cap);
    const minute = minute0;
    const pop = popularFor(state.heroId, minute);
    const popShare = new Map(pop.map((p) => [p.item.cls, p]));
    const wrMap = wr0;
    const dmgType = autoDamageType(state.heroId);
    const picks = [];
    const add = (x, tag, why) => {
      if (!x) return;
      const ex = picks.find((p) => p.cls === x.cls);
      if (ex) { ex.tags.push(tag); return; }
      picks.push({ ...x, tag, tags: [tag], tagWhy: why });
    };
    const best = (f, filter = () => true) => L.filter(filter).sort((a, b) => f(b) - f(a))[0];
    add(best((x) => x.ts), 'Meilleur rapport', 'le plus de gain par âme, en comptant le temps pour le payer');
    add(best((x) => x.dDps * tempo(x) / Math.max(1, x.price), (x) => x.dDps > 0.005), 'Le plus de dégâts', 'le plus de dégâts pour le prix');
    add(best((x) => x.dEhp * tempo(x) / Math.max(1, x.price), (x) => x.dEhp > 0.005), 'Le plus solide', 'le plus de survie pour le prix');
    add(best((x) => x.ts, (x) => x.replaces.length > 0), 'Amélioration', 'améliore un item que tu as déjà, sans prendre d\'emplacement');
    const popPick = pop.map((p) => L.find((x) => x.cls === p.item.cls)).find(Boolean);
    add(popPick, 'Choix des joueurs', 'l\'item le plus acheté par les joueurs à ce moment de la partie');
    const abilGain = (x) => x.abilityDelta.reduce((a, d) => a + Math.max(0, d.after - d.before), 0) / Math.max(1, x.abilityDelta.reduce((a, d) => a + d.before, 0));
    add(best((x) => abilGain(x) * tempo(x) / Math.max(1, x.price), (x) => x.slot === 'spirit' && abilGain(x) > 0.02), 'Pour les sorts', 'le plus de dégâts de sorts pour le prix');
    // Une piste par arbre d'items, pour toujours voir l'option arme, vitalité et spirit (même faible).
    const TREE = { weapon: 'Option Arme', vitality: 'Option Vitalité', spirit: 'Option Spirit (AP)' };
    for (const slot of ['weapon', 'vitality', 'spirit']) {
      if (picks.some((p) => p.slot === slot)) continue;
      // côté spirit, on cherche ce qui fait monter les sorts (c'est le but d'un build AP)
      const f = slot === 'spirit' ? (x) => abilGain(x) * 10 + x.ts * 0.01 : (x) => x.ts;
      add(best(f, (x) => x.slot === slot), TREE[slot], 'le meilleur item de cet arbre à ce prix');
    }
    // encore d'autres bonnes pistes, pour avoir du choix
    const maxOpts = opts.max || 9;
    for (const x of L.slice().sort((a, b) => b.ts - a.ts)) {
      if (picks.length >= maxOpts) break;
      if (!picks.some((p) => p.cls === x.cls)) add(x, 'Autre piste', 'parmi les meilleurs rapports de l\'étape');
    }
    // classement : de la meilleure recommandation à la moins bonne
    picks.sort((a, b) => b.ts - a.ts);
    const ref = picks[0];
    const cheapest = Math.min(...picks.map((p) => p.price));
    const options = picks.slice(0, maxOpts).map((x) => {
      const it = idx.itemByCls.get(x.cls);
      const proc = PROCS[x.cls];
      const pros = [...x.story.slice(0, 3)];
      const fo = farmOf(it);
      const rg = regenOf(it);
      if (lk > 0 && rg > 0) pros.unshift(`Lane : +${String(rg).replace('.', ',')} PV/s de régénération, environ ${Math.round(rg * LANE_GAP)} PV rendus entre deux échanges. Tu restes plus longtemps sans rentrer à la base.`);
      if (lk > 0 && fo.weapon > 0) pros.unshift(`Farm : +${Math.round(fo.weapon * 100)} % de dégâts d'arme contre les sbires et les monstres, donc plus d'âmes en lane.`);
      const ps = popShare.get(x.cls);
      if (ps && ps.share >= 0.05) pros.push(`Les joueurs l'achètent souvent à ce moment (${Math.round(ps.share * 100)} % des achats).`);
      const wrr = wrMap.get(it.id);

      const cons = [];
      if (lk > 0 && fo.weapon < 0) cons.push(`Farm plus lent : ${Math.round(fo.weapon * 100)} % de dégâts d'arme contre les sbires et les monstres.`);
      if (x.dDps < 0.005) cons.push('Ne t\'apporte presque aucun dégât.');
      if (x.dEhp < 0.005) cons.push('Ne te rend pas plus solide.');
      if (x.price > cheapest) cons.push(`Plus cher : environ ${((x.price - cheapest) / c.soulsPerMin).toFixed(1).replace('.', ',')} min de farm de plus que l'option la moins chère.`);
      if (proc && proc.note && /\b(si|quand|au-delà|à moins de|au-dessus|sous|après|lorsque)\b/i.test(proc.note)) cons.push(`Sous condition : ${proc.note.replace(/\.$/, '')}.`);
      if (x.status.code === 'estime') cons.push('Effet calculé avec des hypothèses (à vérifier en jeu).');
      if (x.status.code === 'partiel') cons.push(it.active ? 'Son effet actif (à déclencher) n\'est pas compté.' : x.status.why + '.');
      if (x.extraSlot && free <= 3) cons.push(`Prend un emplacement (il en reste ${free}).`);
      const ctr = counterInfo(it);
      if (ctr) cons.push(ctr);
      if (x.price >= 1600 && x.price > cheapest) {
        const bd = bundleAlternative(state, ctxIn, x.cls, rk);
        if (bd) { const t = bundleSentence(bd, x.name); if (t.con) cons.push(t.con); else pros.push(t.pro); x.bundle = bd; }
      }
      if (it.active) {
        const nAct = owned.filter((c2) => idx.itemByCls.get(c2)?.active).length;
        if (nAct === 1) cons.push('Ce serait ton 2e objet actif : c\'est déjà beaucoup à gérer en combat (compté à 55 % d\'utilisation).');
        else if (nAct >= 2) cons.push(`Ce serait ton ${nAct + 1}e objet actif : c'est trop, tu ne les utiliseras pas tous (compté à 30 %).`);
        else pros.push('Objet actif : à déclencher toi-même (compté comme utilisé dès qu\'il est prêt, 90 % du temps).');
      }
      if (it.slot === 'spirit' && dmgType === 'ad' && !(ps && ps.share >= 0.05)) cons.push('Ton héros profite peu du spirit (les joueurs le jouent surtout à l\'arme) : −20 % dans ma note.');
      if (it.slot === 'weapon' && dmgType === 'ap' && !(ps && ps.share >= 0.05)) cons.push('Ton héros se joue surtout aux sorts : l\'arme compte moins pour lui (−20 % dans ma note).');
      if (pop.length && !ps) cons.push('Rarement acheté par les joueurs à ce moment.');

      if (it.slot === 'spirit') {
        const g = abilGain(x);
        if (g < 0.05) cons.push(`Tes sorts n'y gagnent presque rien (+${Math.round(g * 100)} % de dégâts de sorts) : ils montent peu avec le spirit.`);
      }
      let vs = '';
      if (ref && x.cls !== ref.cls) {
        const d = (a) => `${a >= 0 ? '+' : ''}${Math.round(a * 100)} %`;
        vs = `Face à ${ref.name} : dégâts ${d(x.dDps - ref.dDps)}, survie ${d(x.dEhp - ref.dEhp)}, ${x.price === ref.price ? 'même prix' : (x.price > ref.price ? '+' : '−') + Math.abs(x.price - ref.price) + ' âmes'}.`;
      }
      const seen = new Set();
      const texts = (it.text || []).filter((t) => (seen.has(t.text) ? false : (seen.add(t.text), true)));
      const what = itemSummary(it)
        .concat(proc && proc.note ? [`Effet : ${proc.note}`] : [])
        .concat(texts.map((t) => `${t.type === 'active' ? 'Actif (texte du jeu)' : 'Texte du jeu'} : ${t.text}`));
      const wrInfo = wrr ? { delta: wrr.delta, wr: wrr.wr, n: wrr.n, reliable: wrr.reliable, adjusted: wrr.adjusted, raw: wrr.raw } : null;
      return { ...x, pros, cons, vs, what, extras: offScore(it), players: ps || null, rankScore: x.ts / (ref ? ref.ts : 1), wrInfo };
    });
    const shown = new Set(options.map((o) => o.cls));
    const others = all.filter((x) => !shown.has(x.cls)).sort((a, b) => b.ts - a.ts).slice(0, opts.others || 12).map((x) => ({
      cls: x.cls, name: x.name, img: x.img, slot: x.slot, price: x.price, dDps: x.dDps, dEhp: x.dEhp,
      why: x.story[0] || 'effet non chiffré ici', status: x.status,
      wrInfo: (() => { const r = wr0.get(idx.itemByCls.get(x.cls)?.id); return r ? { delta: r.delta, wr: r.wr, n: r.n, reliable: r.reliable, adjusted: r.adjusted, raw: r.raw } : null; })(),
    }));
    const cloud = all.map((x) => ({ cls: x.cls, name: x.name, slot: x.slot, price: x.price, dDps: x.dDps, dEhp: x.dEhp, ts: x.ts, inCap: x.price <= cap, active: idx.itemByCls.get(x.cls)?.active }));
    return { step: owned.length + 1, netWorth: nw, minute, before: rk.before, options, others, free, cap, cloud, weight: c.weight, lane: lk > 0 ? { k: lk, weight: laneWeight(c, nw) } : null };
  }

  // Revente : vendre un item possédé (50 % remboursés) pour en acheter un autre.
  function sellOptions(state, ctxIn, top = 8) {
    const c = resolveCtx(ctxIn, state.heroId);
    const owned = state.items || [];
    const before = compute(state, c);
    const out = [];
    for (const sell of owned) {
      const si = idx.itemByCls.get(sell);
      if (!si) continue;
      const rest = owned.filter((x) => x !== sell);
      const budget = (state.souls || 0) + Math.floor(si.cost / 2);
      for (const it of G.items) {
        if (it.legendary || owned.includes(it.cls) || it.cls === sell) continue;
        if ((idx.upgradeOf.get(it.cls) || []).some((u) => rest.includes(u))) continue;
        const { price, replaces } = priceFor(it, rest);
        if (price > budget) continue;
        const after = compute({ ...state, items: [...rest.filter((x) => !replaces.includes(x)), it.cls], netWorth: before.netWorth }, c);
        const sc = score(before, after, c.weight);
        if (sc.value <= 0) continue;
        out.push({ sell, sellName: si.name, sellImg: si.img, refund: Math.floor(si.cost / 2), buy: it.cls, buyName: it.name, buyImg: it.img, price, dDps: sc.dDps, dEhp: sc.dEhp, value: sc.value, lost: si.cost - Math.floor(si.cost / 2) });
      }
    }
    out.sort((a, b) => b.value - a.value);
    return out.slice(0, top);
  }

  function coverage() {
    const items = G.items.filter((i) => !i.legendary);
    const counts = { ok: 0, estime: 0, util: 0, partiel: 0, non: 0 };
    for (const i of items) counts[itemStatus(i).code]++;
    return { ...counts, total: items.length };
  }

  // Profil de chaque héros sans item : part arme / sorts, gain par point de spirit, solidité,
  // et où les joueurs mettent leurs âmes (statistiques réelles si disponibles).
  function heroProfiles(netWorth = 15000, ctxIn) {
    const c = resolveCtx({ ...(ctxIn || {}), preset: 'teamfight', target: 'auto', profile: 'none' });
    const rows = G.heroes.map((h) => {
      const tiers = h.abilities.map(() => 1);
      const r = compute({ heroId: h.id, items: [], netWorth, abilityTiers: tiers }, c);
      const sp = compute({ heroId: h.id, items: [], netWorth, abilityTiers: tiers, extraSpirit: 40 }, c);
      const wp = compute({ heroId: h.id, items: [], netWorth, abilityTiers: tiers, extraWeaponPct: 0.3 }, c);
      const weaponShare = r.totals.total > 0 ? r.totals.weapon / r.totals.total : 1;
      const spiritGain = r.totals.total > 0 ? sp.totals.total / r.totals.total - 1 : 0;
      const weaponGain = r.totals.total > 0 ? wp.totals.total / r.totals.total - 1 : 0;
      return { id: h.id, name: h.name, img: h.img, hp: r.stats.maxHp, weaponDps: r.stats.sustainedDps, abilityBurst: r.abilities.reduce((a, x) => a + x.perCast, 0), weaponShare, spiritGain, weaponGain, players: playerSlotShare(h.id) };
    });
    const hps = rows.map((r) => r.hp).sort((a, b) => a - b);
    const q = (x) => hps.filter((v) => v <= x).length / hps.length;
    for (const r of rows) {
      const ratio = r.spiritGain / Math.max(1e-6, r.weaponGain);
      r.modelStyle = ratio > 1.3 ? 'Spirit (AP)' : ratio < 0.75 ? 'Arme (AD)' : 'Hybride';
      const pl = r.players;
      // Style d'après les achats réels des joueurs (hors vitalité) ; à défaut, d'après le modèle.
      const sp = pl ? pl.spirit / Math.max(1e-6, pl.spirit + pl.weapon) : null;
      r.style = sp === null ? r.modelStyle : sp > 0.62 ? 'Spirit (AP)' : sp < 0.38 ? 'Arme (AD)' : 'Hybride';
      r.styleSource = sp === null ? 'modèle' : 'joueurs';
      const hq = q(r.hp);
      const vit = r.players ? r.players.vitality : null;
      r.durability = hq >= 0.75 || (vit !== null && vit > 0.4) ? 'Solide' : hq <= 0.25 ? 'Fragile' : 'Moyen';
      r.role = r.durability === 'Solide' ? (r.style === 'Spirit (AP)' ? 'Tank / mage' : 'Bruiser / tank') : r.durability === 'Fragile' ? (r.style === 'Arme (AD)' ? 'Tireur fragile' : 'Assassin / mage') : (r.style === 'Hybride' ? 'Polyvalent' : r.style === 'Arme (AD)' ? 'Tireur' : 'Mage');
    }
    return rows;
  }
  // Lecture des statistiques joueurs (format 2 : toutes les entrées fiables, avec la moyenne du héros).
  const byIdCache = new Map();
  function itemById(id) {
    if (!byIdCache.size) for (const i of G.items) byIdCache.set(i.id, i);
    return byIdCache.get(id);
  }
  function heroWindow(w, heroId) {
    const h = w.heroes[heroId];
    if (!h) return null;
    if (Array.isArray(h)) return { base: null, n: null, rows: h.map((r) => ({ id: r.id, n: null, share: r.share, wr: r.wr, sold: r.sold })) };
    const adj = h.adj ? new Map(h.adj.items.map(([id, n, a]) => [id, { n, a }])) : null;
    return { base: h.base, n: h.n, adjBase: h.adj ? h.adj.base : null, rows: h.items.map(([id, n, wr, sold]) => ({ id, n, share: n / Math.max(1, h.n), wr, sold, adj: adj ? adj.get(id) || null : null })) };
  }
  function windowFor(minute) {
    const pop = G.popular;
    if (!pop || !pop.windows) return null;
    const sec = minute * 60;
    return pop.windows.find((x) => sec >= x.from && sec < x.to) || pop.windows[pop.windows.length - 1];
  }
  function playerSlotShare(heroId) {
    const pop = G.popular;
    if (!pop || !pop.windows) return null;
    const tot = { weapon: 0, vitality: 0, spirit: 0 };
    for (const w of pop.windows) {
      const hw = heroWindow(w, heroId);
      if (!hw) continue;
      for (const r of hw.rows) { const it = itemById(r.id); if (it) tot[it.slot] += r.share * it.cost; }
    }
    const sum = tot.weapon + tot.vitality + tot.spirit;
    if (!sum) return null;
    return { weapon: tot.weapon / sum, vitality: tot.vitality / sum, spirit: tot.spirit / sum };
  }
  function popularFor(heroId, minute, top = 12) {
    const w = windowFor(minute);
    const hw = w && heroWindow(w, heroId);
    if (!hw) return [];
    return hw.rows.slice().sort((x, y) => y.share - x.share).slice(0, top)
      .map((r) => ({ ...r, item: itemById(r.id), window: w, base: hw.base })).filter((r) => r.item);
  }
  // Taux de victoire par item pour un héros, comparé à la moyenne du héros au même moment.
  // minute = null : toute la partie (tranches cumulées). Écart « fiable » s'il dépasse 2 erreurs types.
  function itemWinRates(heroId, minute = null) {
    const pop = G.popular;
    if (!pop || !pop.windows || pop.format !== 2) return { rows: [], base: null };
    const ws = minute === null ? pop.windows : [windowFor(minute)];
    const acc = new Map();
    let baseW = 0, baseN = 0;
    for (const w of ws) {
      const hw = heroWindow(w, heroId);
      if (!hw) continue;
      baseW += hw.base * hw.n; baseN += hw.n;
      for (const r of hw.rows) {
        const e = acc.get(r.id) || { id: r.id, n: 0, wins: 0, sold: 0, exp: 0, an: 0, as: 0 };
        e.n += r.n; e.wins += r.wr * r.n; e.sold += r.sold * r.n; e.exp += hw.base * r.n; // attendu si l'item ne changeait rien
        // Victoires corrigées selon l'avance en âmes au moment de l'achat, comparées à la moyenne du héros
        if (r.adj && hw.adjBase !== null) { e.an += r.adj.n; e.as += (r.adj.a - hw.adjBase) * r.adj.n; }
        acc.set(r.id, e);
      }
    }
    const rows = [...acc.values()].map((e) => {
      const wr = e.wins / e.n, exp = e.exp / e.n;
      if (e.an >= 150) {
        const d = e.as / e.an, se = Math.sqrt(0.25 / e.an);
        return { id: e.id, item: itemById(e.id), n: e.n, wr, delta: d, raw: wr - exp, adjusted: true, sold: e.sold / e.n, reliable: Math.abs(d) > 2 * se, se };
      }
      const se = Math.sqrt(Math.max(1e-6, wr * (1 - wr)) / e.n);
      return { id: e.id, item: itemById(e.id), n: e.n, wr, delta: wr - exp, raw: wr - exp, adjusted: false, sold: e.sold / e.n, reliable: Math.abs(wr - exp) > 2 * se, se };
    }).filter((r) => r.item);
    return { rows, base: baseN ? baseW / baseN : null, window: minute === null ? null : ws[0] };
  }

  // ---------------------------------------------------------------- code de build pour le jeu
  // Format du presse-papiers de l'éditeur de builds de Deadlock : Base64( trame zstd( protobuf ) ).
  // La trame zstd peut contenir un bloc non compressé (accepté par le jeu selon les outils de la communauté).
  // Champs : 1 hero_build_id (≠ 0 obligatoire), 2 héros, 5 nom, 6 description, 7 langue, 8 version,
  // 10 détails { 1 catégories { 1 items { 1 id }, 2 nom, 3 description, 4 largeur (float), 5 hauteur } }.
  function pbWriter() {
    const out = [];
    const varint = (v) => { let n = BigInt(v); if (n < 0n) n += 1n << 64n; do { let b = Number(n & 0x7fn); n >>= 7n; if (n) b |= 0x80; out.push(b); } while (n); };
    const w = {
      V(f, v) { varint((f << 3) | 0); varint(v); return w; },
      B(f, bytes) { varint((f << 3) | 2); varint(bytes.length); for (const b of bytes) out.push(b); return w; },
      S(f, str) { return w.B(f, Array.from(new TextEncoder().encode(str || ''))); },
      F(f, x) { varint((f << 3) | 5); const dv = new DataView(new ArrayBuffer(4)); dv.setFloat32(0, x, true); for (let k = 0; k < 4; k++) out.push(dv.getUint8(k)); return w; },
      bytes() { return out.slice(); },
    };
    return w;
  }
  function zstdRaw(p) {
    const n = p.length;
    const head = n <= 255 ? [0x20, n] : n <= 65791 ? [0x60, (n - 256) & 255, (n - 256) >> 8] : [0xA0, n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
    const bh = (n << 3) | 1; // dernier bloc, type « raw »
    return [0x28, 0xB5, 0x2F, 0xFD, ...head, bh & 255, (bh >> 8) & 255, (bh >> 16) & 255, ...p];
  }
  function toBase64(bytes) {
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    return typeof btoa === 'function' ? btoa(bin) : Buffer.from(bin, 'binary').toString('base64');
  }
  function buildCode(b) {
    const details = pbWriter();
    for (const cat of b.categories) {
      const cw = pbWriter();
      for (const id of cat.items) cw.B(1, pbWriter().V(1, id).bytes());
      const n = cat.items.length;
      cw.S(2, cat.name).S(3, cat.desc || '').F(4, 12 + 81.75 * Math.min(Math.max(n, 1), 13));
      if (n > 13) cw.F(5, 178.5 + 112.125 * (Math.ceil(n / 13) - 1));
      details.B(1, cw.bytes());
    }
    const out = pbWriter().V(1, b.buildId || 1).V(2, b.heroId).S(5, b.name).S(6, b.desc || '').V(7, 0).V(8, 0).B(10, details.bytes());
    return toBase64(zstdRaw(out.bytes()));
  }

  const api = {
    buildCode,
    heroProfiles, popularFor, playerSlotShare, itemWinRates, playerInsights, itemSummary, counterInfo, meleeHeroes, bundleAlternative, bundleSentence, buildPath, stepOptions, compareStyles, STYLES, autoDamageType,
    init, compute, stageFor, rank, sellOptions, coverage, itemStatus, priceFor, weaponCore, investBonus, heroLevel, targetFor,
    PRESETS, DISTANCES, TARGETS, AUTO_FIGHT, autoDists, ARCHETYPES, autoArchetype, DEFAULT_CTX, PROCS, UNITS_PER_M, RELOAD_EXTRA,
    get data() { return G; }, idx,
  };
  return api;
});
