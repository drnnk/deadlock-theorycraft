// Tests du moteur : s'ils échouent après une mise à jour des données, la publication est bloquée.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const E = require('../src/engine.js');
const G = require('../data/game.json');
E.init(G);
const heroId = (name) => G.heroes.find((h) => h.name === name).id;

test('les données ont la forme attendue', () => {
  assert.ok(G.heroes.length >= 30);
  assert.ok(G.items.filter((i) => !i.legendary).length >= 120);
  assert.ok(G.costBonuses.weapon.length > 3);
});

test('DPS sans item = chiffres de l\'API (armes sans rafale, ±1 %)', () => {
  for (const h of G.heroes) {
    const w = h.weapon;
    const c = E.weaponCore(w, 0, 0, 0, 0);
    const dps = c.ammoPerSec * c.pellets * w.bullet_damage;
    assert.ok(Math.abs(dps / w.damage_per_second - 1) < 0.01, `${h.name} rafale ${dps} vs ${w.damage_per_second}`);
    if ((w.burst_shot_count || 1) === 1) {
      const sus = c.clip * c.pellets * w.bullet_damage / (c.magTime + c.reload);
      assert.ok(Math.abs(sus / w.damage_per_second_with_reload - 1) < 0.01, `${h.name} soutenu ${sus} vs ${w.damage_per_second_with_reload}`);
    }
  }
});

test('armes à rafale : soutenu à ±5 % de l\'API', () => {
  for (const h of G.heroes.filter((x) => (x.weapon.burst_shot_count || 1) > 1)) {
    const w = h.weapon; const c = E.weaponCore(w, 0, 0, 0, 0);
    const sus = c.clip * c.pellets * w.bullet_damage / (c.magTime + c.reload);
    assert.ok(Math.abs(sus / w.damage_per_second_with_reload - 1) < 0.05, h.name);
  }
});

test('bonus d\'investissement : paliers', () => {
  assert.equal(E.investBonus('weapon', 0).bonus, 0);
  assert.equal(E.investBonus('weapon', 800).bonus, G.costBonuses.weapon[0].bonus);
  assert.equal(E.investBonus('weapon', 1599).bonus, G.costBonuses.weapon[0].bonus);
});

test('chaque héros se calcule sans erreur ni NaN, avec et sans items', () => {
  const some = G.items.filter((i) => !i.legendary).slice(0, 40).map((i) => i.cls);
  for (const h of G.heroes) {
    for (const items of [[], some.slice(0, 12), some.slice(20, 32)]) {
      const r = E.compute({ heroId: h.id, items, souls: 3000, abilityTiers: [1, 1, 1, 1] }, {});
      for (const [k, v] of Object.entries(r.totals)) assert.ok(Number.isFinite(v) || k === 'ttk', `${h.name} ${k}=${v}`);
    }
  }
});

test('Extra Health augmente la survie, pas les dégâts', () => {
  const s = { heroId: heroId('Haze'), items: [], souls: 800 };
  const rk = E.rank(s, {});
  const eh = rk.list.find((x) => x.cls === 'upgrade_health');
  assert.ok(eh, 'Extra Health présent');
  assert.ok(eh.dEhp > 0.1);
  assert.equal(Math.round(eh.dDps * 1000), 0);
});

test('acheter ne change pas le niveau du héros dans le classement', () => {
  const s = { heroId: heroId('Haze'), items: [], souls: 800 };
  const before = E.compute(s, {});
  const after = E.compute({ ...s, items: ['upgrade_cooldown_reduction'], netWorth: before.netWorth }, {});
  assert.equal(after.level, before.level);
});

test('amélioration : prix réduit du composant possédé', () => {
  const up = G.items.find((i) => i.components.length === 1 && !i.legendary);
  const comp = E.idx.itemByCls.get(up.components[0]);
  const p = E.priceFor(up, [comp.cls]);
  assert.equal(p.price, up.cost - comp.cost);
  assert.deepEqual(p.replaces, [comp.cls]);
});

test('tout item avec un passif est codé ou classé', () => {
  const cov = E.coverage();
  assert.equal(cov.non, 0, 'des items à passif ne sont pas codés');
});

test('résistances : empilement multiplicatif', () => {
  const s = { heroId: heroId('Abrams'), items: [], souls: 0 };
  const two = G.items.filter((i) => i.props.BulletResist && i.props.BulletResist.sec === 'innate' && !i.legendary).slice(0, 2);
  const r = E.compute({ ...s, items: two.map((i) => i.cls) }, {});
  const [a, b] = two.map((i) => i.props.BulletResist.v / 100);
  assert.ok(Math.abs(r.stats.bulletRes - (1 - (1 - a) * (1 - b))) < 1e-9);
});

test('ordre d\'achat : le premier achat est un item à 800 (tempo)', () => {
  for (const name of ['Haze', 'Rat King', 'Kelvin', 'Abrams', 'Infernus', 'Wraith']) {
    const path = E.buildPath({ heroId: heroId(name), items: [], souls: 0 }, {}, { steps: 2 });
    assert.equal(path[0].price, 800, `${name} : ${path[0].name} à ${path[0].price}`);
  }
});

test('ordre d\'achat : on ne revend que pour acheter plus cher', () => {
  const path = E.buildPath({ heroId: heroId('Haze'), items: [], souls: 0 }, {}, { steps: 20 });
  for (const st of path.filter((x) => x.sell)) {
    const sold = E.idx.itemByCls.get(st.sell);
    assert.ok(st.cost > sold.cost, `${st.name} (${st.cost}) en revendant ${sold.name} (${sold.cost})`);
  }
});

test('code de build pour le jeu : Base64 d\'une trame zstd, protobuf lisible', () => {
  const h = G.heroes.find((x) => x.name === 'Haze');
  const ids = G.items.slice(0, 3).map((i) => i.id);
  const code = E.buildCode({ heroId: h.id, name: 'Test', categories: [{ name: 'Début', items: ids }] });
  assert.ok(code.startsWith('KLUv/'), code.slice(0, 10));
  const bytes = Buffer.from(code, 'base64');
  assert.deepEqual([...bytes.subarray(0, 4)], [0x28, 0xb5, 0x2f, 0xfd]);
  const hl = bytes[4] === 0x20 ? 2 : 3;
  const p = bytes.subarray(4 + hl + 3);
  // champ 1 (hero_build_id) = 1, puis champ 2 = id du héros
  assert.equal(p[0], 0x08); assert.equal(p[1], 1); assert.equal(p[2], 0x10);
  // les ids d'items apparaissent en varint dans la charge utile
  const varint = (v) => { const o = []; let n = BigInt(v); do { let b = Number(n & 0x7fn); n >>= 7n; if (n) b |= 0x80; o.push(b); } while (n); return Buffer.from(o); };
  for (const id of ids) assert.ok(p.includes(varint(id)), `item ${id}`);
  const blockSize = (bytes[4 + hl] | (bytes[4 + hl + 1] << 8) | (bytes[4 + hl + 2] << 16)) >> 3;
  assert.equal(blockSize, p.length);
});

test('atelier : l\'item n°1 ne dépend pas des âmes en poche (début de partie)', () => {
  for (const souls of [0, 800, 42100]) {
    const st = E.stepOptions({ heroId: heroId('Rat King'), items: [], souls }, {});
    assert.equal(st.step, 1);
    assert.ok(st.options[0].price <= 1600, `${souls} âmes : ${st.options[0].name} à ${st.options[0].price}`);
  }
});

test('atelier : au premier item, aucune carte au-dessus de 800 (tempo)', () => {
  for (const name of ['Rat King', 'Haze', 'Kelvin', 'Abrams']) {
    const st = E.stepOptions({ heroId: heroId(name), items: [], souls: 0 }, {});
    for (const o of st.options) assert.ok(o.price <= 800, `${name} : ${o.name} à ${o.price}`);
  }
});

test('objets actifs : comptés, et moins utiles quand on en a déjà un', () => {
  const s = { heroId: heroId('Haze'), items: ['upgrade_health'], souls: 0, netWorth: 12000 };
  const alone = E.rank(s, {}).list.find((x) => x.cls === 'upgrade_surging_power');
  assert.ok(alone.dDps > 0 || alone.dEhp > 0, 'Vampiric Burst rapporte quelque chose');
  const withOne = E.rank({ ...s, items: [...s.items, 'upgrade_fury_trance'] }, {}).list.find((x) => x.cls === 'upgrade_surging_power');
  assert.ok(withOne.dEhp < alone.dEhp, '2e actif moins utilisé');
  const st = E.stepOptions({ heroId: heroId('Haze'), items: ['upgrade_fury_trance'], souls: 0 }, {});
  for (const o of st.options.filter((o) => E.idx.itemByCls.get(o.cls).active)) assert.ok(o.cons.some((c) => /2e objet actif/.test(c)), o.name);
});

test('même prix, autre choix : un item à 1600 est comparé à deux items moins chers', () => {
  const s = { heroId: heroId('Rat King'), items: ['upgrade_health', 'upgrade_headshot_booster', 'upgrade_close_range'], souls: 0, netWorth: 4000 };
  const bd = E.bundleAlternative(s, {}, 'upgrade_intensifying_clip');
  assert.ok(bd && bd.items.length >= 2);
  assert.ok(bd.spent <= 1600);
});

test('phase de lane : le 1er item privilégie dégâts et farm, et l\'effet disparaît vers 4000 âmes', () => {
  const st = E.stepOptions({ heroId: heroId('Rat King'), items: [], souls: 0 }, {});
  assert.ok(st.lane && st.lane.k === 1);
  assert.notEqual(E.idx.itemByCls.get(st.options[0].cls).slot, 'vitality', `1er choix : ${st.options[0].name}`);
  assert.ok(st.options.find((o) => o.cls === 'upgrade_non_player_bonus')?.pros.some((p) => /Farm/.test(p)), 'Monster Rounds : farm expliqué');
  const late = E.stepOptions({ heroId: heroId('Rat King'), items: ['upgrade_health', 'upgrade_headshot_booster', 'upgrade_close_range', 'upgrade_non_player_bonus'], souls: 0 }, {}); // 3200 investies + 800 = 4000
  assert.equal(late.lane, null);
});

test('phase de lane : la régénération compte (Extra Regen proposé quand les joueurs le prennent)', () => {
  const st = E.stepOptions({ heroId: heroId('Abrams'), items: [], souls: 0 }, {}, { max: 12 });
  const er = st.options.find((o) => o.cls === 'upgrade_health_regen' || o.name === 'Extra Regen');
  assert.ok(er, 'Extra Regen dans les propositions');
  assert.ok(er.pros.some((p) => /régénération/.test(p)));
});

test('victoires corrigées : si présentes, elles remplacent l\'écart brut (comparées à la moyenne du héros)', () => {
  const h = heroId('Rat King');
  const it = G.items.find((i) => i.cls === 'upgrade_health');
  const popular = { format: 2, windows: [{ from: 0, to: 3600, heroes: { [h]: {
    base: 0.5, n: 1000, items: [[it.id, 1000, 0.6, 0.1]],
    adj: { base: 0.05, n: 1000, items: [[it.id, 1000, 0.03]] },
  } } }] };
  E.init({ ...G, popular });
  const r = E.itemWinRates(h, 5).rows.find((x) => x.id === it.id);
  assert.ok(r.adjusted);
  assert.ok(Math.abs(r.delta - (-0.02)) < 1e-9, `delta ${r.delta}`);
  assert.ok(Math.abs(r.raw - 0.1) < 1e-9);
  E.init(G);
});
