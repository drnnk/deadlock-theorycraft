/* Interface de Deadlock Theorycraft. Dépend de DTEngine et des données intégrées (#game-data). */
(function () {
  'use strict';
  const E = window.DTEngine;
  const G = JSON.parse(document.getElementById('game-data').textContent);
  E.init(G);

  const $ = (sel, el = document) => el.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n, d = 0) => (Number.isFinite(n) ? n.toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: d }) : '∞');
  const pct = (x, d = 0) => `${x >= 0 ? '+' : ''}${fmt(x * 100, d)} %`;
  const itemBy = (cls) => E.idx.itemByCls.get(cls);
  const SLOT_FR = { weapon: 'Arme', vitality: 'Vitalité', spirit: 'Spirit' };
  const STATUS_FR = { ok: 'calculé', estime: 'estimé', util: 'utilitaire', partiel: 'partiel', non: 'non codé' };
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* stockage indisponible */ } },
  };

  // ---------------------------------------------------------------- état
  const defaultHero = (G.heroes.find((h) => h.name === 'Haze') || G.heroes[0]).id;
  const saved = store.get('dt-state', null);
  const S = Object.assign({
    heroId: defaultHero, items: [], souls: 800, abilityTiers: [0, 0, 0, 0], imbue: null,
    ctx: { ...E.DEFAULT_CTX }, minute: 6, tab: 'buy', shopSlot: 'weapon', heroNW: 15000,
  }, saved || {});
  S.ctx = { ...E.DEFAULT_CTX, ...(S.ctx || {}) };
  if ((S.v || 0) < 2) { S.ctx.preset = 'auto'; S.ctx.distance = 'auto'; S.ctx.target = 'auto'; S.v = 2; } // passage aux réglages automatiques
  if (!E.idx.heroById.has(S.heroId)) S.heroId = defaultHero;
  S.items = S.items.filter((c) => itemBy(c));
  const ui = { open: null, shopQuery: '', heroQuery: '' };
  const save = () => store.set('dt-state', S);

  // ---------------------------------------------------------------- rendu principal
  function render() {
    save();
    const hero = E.idx.heroById.get(S.heroId);
    const r = E.compute(S, S.ctx);
    renderSide(hero, r);
    renderBoard(hero, r);
  }

  // Type d'item : actif (à déclencher), passif (effet automatique) ou stats seules.
  function itemKind(it) {
    if (it.active) return { code: 'active', label: 'Actif', hint: 'à déclencher avec une touche' };
    const t = it.tip || [];
    if (t.some((x) => x.type === 'passive') || (it.text || []).some((x) => x.type === 'passive')) return { code: 'passive', label: 'Passif', hint: 'effet automatique' };
    return { code: 'stats', label: 'Stats', hint: 'que des statistiques' };
  }
  const kindBadge = (it) => { const k = itemKind(it); return `<span class="kind k-${k.code}" title="${esc(k.hint)}">${k.label}</span>`; };
  const tipText = (t) => esc(t).replace(/\[\[([\s\S]*?)\]\]/g, '<b>$1</b>').replace(/\n+/g, '<br>');
  // Infobulle du jeu, textes officiels en français.
  function gameTipHtml(it) {
    const secs = it.tip || [];
    if (!secs.length) {
      const texts = (it.text || []).filter((t, k, a) => a.findIndex((u) => u.text === t.text) === k);
      return `<div class="gtip">${texts.map((t) => `<p>${esc(t.text)}</p>`).join('') || '<p class="muted">Pas de texte du jeu.</p>'}</div>`;
    }
    const lines = (ls) => ls.length ? `<div class="gt-lines">${ls.map((x) => `<div class="${x.imp ? 'imp' : ''}"><span>${esc(x.l)}</span><b>${esc(x.v)}</b></div>`).join('')}</div>` : '';
    return `<div class="gtip">${it.fr && it.fr !== it.name ? `<div class="gt-fr">En jeu : ${esc(it.fr)}</div>` : ''}${secs.map((x) => x.type === 'innate'
      ? lines(x.lines)
      : `<div class="gt-sec gt-${x.type}"><span class="kind k-${x.type === 'active' ? 'active' : 'passive'}">${x.type === 'active' ? 'Actif' : 'Passif'}</span>${x.text ? `<p>${tipText(x.text)}</p>` : ''}${lines(x.lines)}</div>`).join('')}</div>`;
  }

  function itemIcon(it, size = 56) {
    return `<div class="icon c-${it.slot}" style="width:${size}px;height:${size}px">${it.img ? `<img src="${esc(it.img)}" alt="" loading="lazy">` : ''}</div>`;
  }

  function renderSide(hero, r) {
    const slots = [];
    for (let k = 0; k < S.ctx.maxSlots; k++) {
      const cls = S.items[k];
      const it = cls && itemBy(cls);
      slots.push(it
        ? `<button class="slot filled c-${it.slot}" data-remove="${esc(cls)}" title="Retirer ${esc(it.name)}" aria-label="Retirer ${esc(it.name)}"><img src="${esc(it.img)}" alt=""><span class="x">✕</span></button>`
        : `<button class="slot" data-open="shop" aria-label="Ajouter un item déjà possédé">+</button>`);
    }
    const inv = ['weapon', 'vitality', 'spirit'].map((s) => {
      const v = r.invest[s];
      const next = v.next ? v.next.gold_threshold : v.spent;
      const unit = s === 'spirit' ? '' : ' %';
      return `<div class="inv"><span>${SLOT_FR[s]}</span><div class="bar"><i class="c-${s}" style="width:${Math.min(100, v.spent / Math.max(1, next) * 100)}%"></i></div><span title="Bonus d'investissement">+${v.bonus}${unit}</span></div>`;
    }).join('');
    const abil = hero.abilities.map((a, k) => {
      const t = S.abilityTiers[k] ?? 0;
      return `<div class="ab ${S.imbue === k ? 'imbued' : ''}">
        <button class="ab-open" data-goab="${k}" title="Voir le détail de ${esc(a.name)}">${a.img ? `<img src="${esc(a.img)}" alt="">` : ''}
        <div class="n">${esc(a.name)}</div></button>
        <div class="pips" role="group" aria-label="Améliorations de ${esc(a.name)}">${[1, 2, 3].map((n) => `<button class="${t >= n ? 'on' : ''}" data-tier="${k}:${n}" aria-label="Palier ${n}"></button>`).join('')}</div>
        <button class="imb" data-imbue="${k}">${S.imbue === k ? 'imprégné ✓' : 'imprégner'}</button>
      </div>`;
    }).join('');

    const c = S.ctx;
    const allAuto = c.preset === 'auto' && c.distance === 'auto' && c.target === 'auto' && !c.targetOverride && c.weight === E.DEFAULT_CTX.weight && c.accuracy === E.DEFAULT_CTX.accuracy;
    const chip = (key, val, label, extra = '') => `<button class="chip ${c[key] === val ? 'on' : ''}" data-ctx="${key}" data-val="${esc(val)}">${label}${extra}</button>`;
    const t = r.target;
    $('#side').innerHTML = `
      <section class="paper s-hero">
        <div class="hero-card">
          ${hero.img ? `<img src="${esc(hero.img)}" alt="">` : '<div></div>'}
          <div>
            <div class="hero-name">${esc(hero.name)}</div>
            <div class="muted">Niveau ${r.level} · ${fmt(r.netWorth)} âmes au total</div>
            <button class="btn small" data-open="hero" style="margin-top:6px">Changer de héros</button>
          </div>
        </div>
        <label class="group" style="display:block"><div class="lbl">Âmes en poche</div>
          <div class="souls"><input id="souls" type="number" inputmode="numeric" min="0" step="50" value="${S.souls}"><span class="tag"><i class="soul"></i> dispo</span></div>
        </label>
        <div class="quick">${[-500, 500, 1000, 3200].map((d) => `<button data-souls="${d}">${d > 0 ? '+' : ''}${d}</button>`).join('')}<button data-souls="reset">0</button></div>
      </section>

      <section class="paper s-ctx">
        <div class="profile-line"><span class="lbl" style="margin:0">Profil de combat</span>
          <b>${esc(E.ARCHETYPES[r.ctx.archetype] ? E.ARCHETYPES[r.ctx.archetype].label : '')}</b>
          <small class="muted">${r.ctx.archetypeAuto ? 'auto' : 'choisi par toi'}</small>
          <button class="linkbtn" data-toggle-profile="1">${ui.showProfile ? 'fermer' : 'changer'}</button></div>
        ${ui.showProfile ? `<div class="profiles">
          <p class="note" style="margin:4px 0 6px">Tu ne sais pas ? Laisse <b>Auto</b> : c'est déjà adapté à ${esc(hero.name)}.</p>
          ${[['auto', `Auto (${E.ARCHETYPES[E.autoArchetype(S.heroId)].label})`, 'adapté à ton héros']].concat(Object.entries(E.ARCHETYPES).map(([k, a2]) => [k, a2.label, PROFILE_HINT[k]])).map(([k, l, d]) => `<button class="prof ${(c.profile || 'auto') === k ? 'on' : ''}" data-ctx="profile" data-val="${k}"><b>${esc(l)}</b><span>${esc(d)}</span></button>`).join('')}
          <details class="adv" ${allAuto ? '' : 'open'}><summary>Réglages détaillés (facultatif)</summary>

        <div class="group"><div class="lbl">Durée</div><div class="chips">${chip('preset', 'auto', 'Selon le profil')}${Object.entries(E.PRESETS).map(([k, p]) => chip('preset', k, p.label, ` <small>${p.T} s</small>`)).join('')}</div></div>
        <div class="group"><div class="lbl">Distance</div><div class="chips">${chip('distance', 'auto', 'Selon le profil')}${Object.entries(E.DISTANCES).map(([k, p]) => chip('distance', k, p.label, ` <small>${p.m} m</small>`)).join('')}</div></div>
        <div class="group"><div class="lbl">Cible</div><div class="chips">${chip('target', 'auto', 'Auto')}${Object.entries(E.TARGETS).map(([k, p]) => chip('target', k, p.label)).join('')}</div>
          <div class="note" style="margin-top:4px">${t.auto ? 'Auto : même nombre d\'âmes que toi. ' : ''}${fmt(t.hp)} PV · armure balles ${fmt(t.bulletRes * 100)} % · résistance spirit ${fmt(t.spiritRes * 100)} %${t.estimated ? ' (estimation)' : ''}</div></div>
        <div class="group"><div class="lbl">Priorité</div>
          <div class="range"><span>Dégâts</span><input type="range" id="weight" min="0" max="1" step="0.05" value="${r.ctx.weight}" aria-label="Priorité dégâts ou survie"><span>Survie</span></div>
        </div>
        <details class="adv"><summary>Encore plus de réglages</summary>
          <div class="fields">
            ${field('accuracy', 'Balles qui touchent (%)', 100)}
            ${field('headshot', 'Tirs à la tête, parmi les balles qui touchent (%)', 100)}
            ${field('hpAbove65', 'Temps passé au-dessus de 65 % de vie (%)', 100)}
            ${field('hpBelow50', 'Temps passé sous 50 % de vie (%)', 100)}
            ${field('enemyAbove50', 'Temps où la cible est au-dessus de 50 % (%)', 100)}
            ${field('abilityHit', 'Sorts qui touchent (%)', 100)}
            ${field('incomingBullet', 'Part des dégâts reçus en balles (%)', 100)}
            ${field('soulsPerMin', 'Âmes gagnées par minute', 1)}
            ${field('maxSlots', 'Emplacements d\'items', 1)}
          </div>
          <div class="group"><div class="lbl">Cible personnalisée</div>
            <div class="fields">
              <span>PV</span><input type="number" data-tgt="hp" value="${c.targetOverride ? c.targetOverride.hp : ''}" placeholder="${t.hp}">
              <span>Armure balles (%)</span><input type="number" data-tgt="bulletRes" value="${c.targetOverride ? c.targetOverride.bulletRes * 100 : ''}" placeholder="${fmt(t.bulletRes * 100)}">
              <span>Résistance spirit (%)</span><input type="number" data-tgt="spiritRes" value="${c.targetOverride ? c.targetOverride.spiritRes * 100 : ''}" placeholder="${fmt(t.spiritRes * 100)}">
            </div>
          </div>
          <button class="btn small ghost" data-reset-ctx="1" style="margin-top:8px">Valeurs par défaut</button>
        </details>
        </details>
        </div>` : ''}
      </section>

      <section class="paper s-build">
        <h2>Ton build <span class="muted">(${S.items.length}/${S.ctx.maxSlots})</span></h2>
        <div class="slots">${slots.join('')}</div>
        <div class="invest">${inv}</div>
        <div class="quick" style="margin-top:10px"><button data-open="shop">+ Ajouter un item possédé</button>${S.items.length ? '<button data-clear="1">Vider</button>' : ''}</div>
      </section>

      <section class="paper s-spells">
        <h2>Sorts</h2>
        <div class="abilities">${abil}</div>
        <p class="note" style="margin:8px 0 0">Les ronds = améliorations achetées avec tes points de sort.</p>
      </section>

`;
  }
  const PROFILE_HINT = {
    bruiser: 'je fonce au contact et j\'encaisse',
    tank: 'je protège l\'équipe, je dure longtemps',
    tireur: 'je tire de loin',
    assassin: 'je surprends, je tue vite, je repars',
    mage: 'je joue surtout avec mes sorts',
    polyvalent: 'un peu de tout',
  };
  function field(key, label, mult) {
    return `<label for="f-${key}">${label}</label><input id="f-${key}" type="number" data-field="${key}" data-mult="${mult}" value="${+(S.ctx[key] * mult).toFixed(2)}">`;
  }

  // ---------------------------------------------------------------- tableau
  const TABS = [['buy', 'Acheter'], ['players', 'Avis sur les items'], ['sell', 'Revendre'], ['spells', 'Sorts'], ['stats', 'Stats'], ['heroes', 'Héros'], ['check', 'À vérifier']];
  function renderBoard(hero, r) {
    $('#tabs').innerHTML = TABS.map(([k, l]) => `<button class="tab ${S.tab === k ? 'on' : ''}" data-tab="${k}" role="tab" aria-selected="${S.tab === k}">${l}</button>`).join('');
    const views = { buy: viewBuy, sell: viewSell, spells: viewSpells, stats: viewStats, players: viewPlayers, heroes: viewHeroes, check: viewCheck };
    $('#view').innerHTML = (views[S.tab] || viewBuy)(hero, r);
  }

  function headSummary(r) {
    return `<div class="summary">
      <span class="pill">Dégâts en ${r.ctx.T} s : <b>${fmt(r.totals.total)}</b></span>
      <span class="pill">DPS : <b>${fmt(r.totals.dps)}</b></span>
      <span class="pill">Survie : <b>${fmt(r.totals.ehp)}</b> PV effectifs</span>
      <span class="pill">Tue la cible en <b>${fmt(r.totals.ttk, 1)}</b> s</span>
      ${r.totals.ccTime > 0.05 ? `<span class="pill">Contrôle : <b>${fmt(r.totals.ccTime, 1)}</b> s</span>` : ''}
      ${r.totals.heal > 0.5 ? `<span class="pill">Soins : <b>${fmt(r.totals.heal)}</b></span>` : ''}
    </div>`;
  }

  let lastRank = null;
  function viewBuy(hero, r) {
    const rk = E.rank(S, S.ctx);
    lastRank = rk;
    const now = rk.list.filter((x) => x.affordable && x.fits);
    const later = rk.list.filter((x) => !x.affordable && x.fits).sort((a, b) => b.perK - a.perK).slice(0, 12);
    const modeTxt = rk.mode === 'slot'
      ? `Plus que ${rk.free} emplacement(s) libre(s) : classement par <b>gain par emplacement</b>.`
      : 'Classement par <b>gain pour 1000 âmes</b>.';
    const maxV = Math.max(0.0001, ...rk.list.slice(0, 30).map((x) => Math.max(Math.abs(x.dDps), Math.abs(x.dEhp))));
    const row = (x, k, isLater) => {
      const it = itemBy(x.cls);
      const disc = x.price < x.cost;
      return `<div class="row ${isLater ? 'later' : ''}" data-row="${esc(x.cls)}">
        <div class="pos">${k + 1}</div>
        ${itemIcon(it)}
        <div>
          <div class="name">${esc(x.name)}</div>
          <div class="sub">
            <span class="tag">${disc ? `<s>${fmt(x.cost)}</s> ` : ''}${fmt(x.price)}</span>
            <span class="badge ${x.status.code}" title="${esc(x.status.why)}">${STATUS_FR[x.status.code]}</span>
            ${kindBadge(it)}
            ${x.replaces.length ? `<span>remplace ${esc(x.replaces.map((c) => itemBy(c).name).join(', '))}</span>` : ''}
            ${isLater ? `<span>dans ~${fmt(x.wait, 1)} min</span>` : ''}
          </div>
          ${x.story.length ? `<div class="story">${x.story.slice(0, 2).map((t) => `<div>• ${esc(t)}</div>`).join('')}</div>` : '<div class="story"><div>• Rien de chiffrable sur les dégâts ou la survie ici.</div></div>'}
          <div class="gains">
            <span>Dégâts ${pct(x.dDps, 1)}</span><div class="bar"><i class="c-weapon" style="width:${Math.max(0, x.dDps) / maxV * 100}%"></i></div>
            <span>Survie ${pct(x.dEhp, 1)}</span><div class="bar"><i class="c-vitality" style="width:${Math.max(0, x.dEhp) / maxV * 100}%"></i></div>
          </div>
        </div>
        <div class="score"><b>${fmt((rk.mode === 'slot' ? x.value : x.perK) * 100, 1)}</b><small>${rk.mode === 'slot' ? 'score' : 'score / 1000 âmes'}</small></div>
        ${ui.open === x.cls ? whyBlock(x) : ''}
      </div>`;
    };
    return `
      <div class="board-head"><div class="title-strip">QUOI ACHETER<small>ON THÉORYCRAFTE ENSEMBLE</small></div>${headSummary(r)}</div>
      ${workshopBlock(r)}
      <details class="adv" style="margin:12px 0"><summary>Voir un ordre d'achat complet calculé automatiquement</summary>${pathBlock(r)}</details>
      <p class="note">${modeTxt} Score = ${fmt(S.ctx.weight * 100)} % dégâts + ${fmt((1 - S.ctx.weight) * 100)} % survie. Clique une ligne pour tout le détail.</p>
      <div class="section-title"><span class="tag"><i class="soul"></i> ${fmt(S.souls)}</span><span class="t">Détail : tout ce qui est achetable maintenant</span><hr></div>
      <div class="rank">${now.length ? now.slice(0, 25).map((x, k) => row(x, k, false)).join('') : '<p class="note">Rien d\'achetable avec tes âmes actuelles.</p>'}</div>
      <div class="section-title"><span class="t">Plus tard (à ${fmt(S.ctx.soulsPerMin)} âmes/min)</span><hr></div>
      <div class="rank">${later.map((x, k) => row(x, k, true)).join('')}</div>`;
  }

  // Badge « victoires » : écart de taux de victoire quand les joueurs achètent l'item à ce moment.
  function wrBadge(w) {
    if (!w) return '<span class="wrb none" title="Pas assez de parties où cet item est acheté à ce moment">victoires : pas de données</span>';
    const d = w.delta * 100;
    const cls = !w.reliable ? 'unsure' : d >= 0 ? 'pos' : 'neg';
    return `<span class="wrb ${cls}" title="${fmt(w.n)} achats à ce moment, ${fmt(w.wr * 100, 1)} % de victoires${w.adjusted ? `. Corrigé selon l'avance ou le retard en âmes au moment de l'achat (sans correction : ${w.raw >= 0 ? '+' : '−'}${fmt(Math.abs(w.raw * 100), 1)} pts)` : ''}">${d >= 0 ? '+' : '−'}${fmt(Math.abs(d), 1)} pts de victoires${w.reliable ? '' : ' (peu sûr)'}</span>`;
  }

  // Atelier : on choisit ensemble, item par item.
  function workshopBlock(r) {
    const st = E.stepOptions(S, S.ctx);
    const owned = S.items.map((c) => itemBy(c)).filter(Boolean);
    const maxV = Math.max(0.01, ...st.options.map((o) => Math.max(o.dDps, o.dEhp)));
    const list = (title, cls, arr, max) => arr.length ? `<div class="pc"><b class="${cls}">${title}</b><ul>${arr.slice(0, max).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>${arr.length > max ? `<details><summary class="note">+ ${arr.length - max} autres</summary><ul>${arr.slice(max).map((t) => `<li>${esc(t)}</li>`).join('')}</ul></details>` : ''}</div>` : '';
    const card = (o, k) => {
      const it = itemBy(o.cls);
      const top = k === 0;
      return `<div class="opt ${top ? 'top' : ''}">
        <div class="opt-rank">${top ? 'MON CHOIX' : 'N° ' + (k + 1)}</div>
        <div class="opt-head">${itemIcon(it, 52)}<div>
          <div class="opt-tags">${o.tags.map((t) => `<span class="otag">${esc(t)}</span>`).join('')}</div>
          <div class="name"><button class="linkbtn" data-item="${esc(o.cls)}" style="font-size:inherit">${esc(o.name)}</button> <span class="tag">${o.price < o.cost ? `<s>${fmt(o.cost)}</s> ` : ''}${fmt(o.price)}</span></div>
          <div style="margin:2px 0 4px">${kindBadge(it)} ${wrBadge(o.wrInfo)}</div>
          <div class="gains"><span>Dégâts ${pct(o.dDps)}</span><div class="bar"><i class="c-weapon" style="width:${Math.max(0, o.dDps) / maxV * 100}%"></i></div>
          <span>Survie ${pct(o.dEhp)}</span><div class="bar"><i class="c-vitality" style="width:${Math.max(0, o.dEhp) / maxV * 100}%"></i></div></div>
          ${top ? '' : `<div class="note">Recommandation : ${fmt(o.rankScore * 100)} % de mon choix</div>`}
        </div></div>
        <div class="what"><b>Ce qu'il fait</b>${gameTipHtml(it)}${E.PROCS[o.cls]?.note ? `<p class="note" style="margin:4px 0 0">Mon calcul : ${esc(E.PROCS[o.cls].note)}</p>` : ''}</div>
        <div class="opt-body">
          ${list('Pourquoi le prendre', 'up', o.pros, 3)}
          ${list('Les points faibles', 'down', o.cons, 3)}
        </div>
        ${o.vs ? `<p class="note" style="margin:4px 0 0">${esc(o.vs)}</p>` : ''}
        <button class="btn small buy" data-pick="${esc(o.cls)}" style="margin-top:8px">Je prends ${esc(o.name)}</button>
      </div>`;
    };
    return `<div class="workshop">
      <div class="section-title" style="margin-top:2px"><span class="tag">Item n° ${st.step}</span><span class="t">On choisit ensemble</span><hr></div>
      <div class="trail">${owned.length ? owned.map((it, k) => `<span class="crumb" title="${esc(it.name)}">${k + 1}. ${esc(it.name)}</span>`).join('<span class="arrow">›</span>') + ` <button class="linkbtn" data-undo="1">annuler le dernier</button>` : '<span class="note">Aucun item pour l\'instant. Voici les pistes pour ton premier achat.</span>'}</div>
      <p class="note">Vers la minute ${fmt(st.minute, 0)} (environ ${fmt(st.netWorth)} âmes investies). Classées de la meilleure à la moins bonne : calcul (dégâts et survie selon ton profil) × tempo × victoires des joueurs. « pts de victoires » = combien les joueurs qui l'achètent à ce moment gagnent plus (ou moins) que prévu, en tenant compte de leur avance ou de leur retard en âmes au moment de l'achat (méthode inspirée du « Win Probability Added » de Statlocker). Les cartes ne dépassent pas ${fmt(st.cap)} âmes à cette étape. Clique un nom pour sa fiche complète.</p>
      ${st.lane ? `<p class="lane-note"><b>Phase de lane.</b> On s'échange des tirs et on farm, ce n'est pas un duel à mort : les dégâts comptent pour ${fmt(st.lane.weight * 100)} % (au lieu de ${fmt(st.weight * 100)} %), le farm compte et les choix des joueurs pèsent plus. Cet effet s'efface vers 4 000 âmes investies.</p>` : ''}
      <div class="chips" style="margin:4px 0 10px"><button class="chip ${ui.wsView !== 'graph' ? 'on' : ''}" data-wsview="cards">Cartes</button><button class="chip ${ui.wsView === 'graph' ? 'on' : ''}" data-wsview="graph">Graphique de tous les items</button></div>
      ${ui.wsView === 'graph' ? itemsChart(st) : ''}
      <div class="opts">${st.options.map((o, k) => card(o, k)).join('')}</div>
      ${st.others.length ? `<details class="adv" style="margin-top:10px"><summary>Les autres possibilités (${st.others.length})</summary>
        <div class="rank" style="margin-top:6px">${st.others.map((x) => `<div class="row" style="grid-template-columns:44px minmax(0,1fr) auto"><div class="icon c-${x.slot}" style="width:44px;height:44px">${x.img ? `<img src="${esc(x.img)}" alt="">` : ''}</div>
          <div><div class="name" style="font-size:16px"><button class="linkbtn" data-item="${esc(x.cls)}" style="font-size:inherit">${esc(x.name)}</button> <span class="tag">${fmt(x.price)}</span> ${wrBadge(x.wrInfo)}</div><div class="story"><div>• ${esc(x.why)}</div></div></div>
          <div class="score"><small>dégâts ${pct(x.dDps)}</small><small>survie ${pct(x.dEhp)}</small><button class="btn small ghost" data-pick="${esc(x.cls)}">Prendre</button></div></div>`).join('')}</div></details>` : ''}
    </div>`;
  }

  // Graphique : chaque item de l'étape placé selon ce qu'il apporte (dégâts →, survie ↑),
  // couleur = arbre, taille = prix. Par défaut ramené à 1000 âmes pour comparer à prix égal.
  function itemsChart(st) {
    const perK = ui.chartMode !== 'raw';
    const pts = st.cloud.map((x) => ({ ...x, X: perK ? x.dDps / (Math.max(1, x.price) / 1000) : x.dDps, Y: perK ? x.dEhp / (Math.max(1, x.price) / 1000) : x.dEhp }));
    const W = 900, H = 460, L = 56, R = 20, T = 16, B = 46;
    const xMax = Math.max(0.02, ...pts.map((p) => p.X)) * 1.08, yMax = Math.max(0.02, ...pts.map((p) => p.Y)) * 1.08;
    // les rares items qui font perdre beaucoup sont collés au bord pour ne pas écraser le graphique
    const xMin = Math.max(-0.03, Math.min(0, ...pts.map((p) => p.X))) - 0.005, yMin = Math.max(-0.03, Math.min(0, ...pts.map((p) => p.Y))) - 0.005;
    for (const p of pts) { p.clipped = p.X < xMin || p.Y < yMin; p.X = Math.max(p.X, xMin); p.Y = Math.max(p.Y, yMin); }
    const X = (v) => L + (v - xMin) / (xMax - xMin) * (W - L - R), Y = (v) => H - B - (v - yMin) / (yMax - yMin) * (H - T - B);
    const COL = { weapon: 'var(--weapon)', vitality: 'var(--vitality)', spirit: 'var(--spirit)' };
    const chosen = new Set(st.options.map((o) => o.cls));
    const top = st.options[0] && st.options[0].cls;
    const labelled = new Set([...chosen, ...pts.filter((p) => p.inCap).sort((a, b) => b.ts - a.ts).slice(0, 10).map((p) => p.cls)]);
    const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => {
      const vx = xMin + f * (xMax - xMin), vy = yMin + f * (yMax - yMin);
      return `<line x1="${L}" x2="${W - R}" y1="${Y(vy)}" y2="${Y(vy)}" stroke="var(--paper-edge)" opacity=".5"/><text x="${L - 6}" y="${Y(vy) + 4}" text-anchor="end" class="ax">${fmt(vy * 100)} %</text>
        <text x="${X(vx)}" y="${H - B + 16}" text-anchor="middle" class="ax">${fmt(vx * 100)} %</text>`;
    }).join('');
    // lignes de même score (priorité dégâts/survie de ton profil)
    const w = st.weight;
    const bestScore = Math.max(...pts.filter((p) => p.inCap).map((p) => w * p.X + (1 - w) * p.Y));
    const iso = [1, 0.5].map((f) => {
      const k = bestScore * f;
      const x1 = xMin, y1 = (k - w * x1) / (1 - w), x2 = xMax, y2 = (k - w * x2) / (1 - w);
      return `<line x1="${X(x1)}" y1="${Y(y1)}" x2="${X(x2)}" y2="${Y(y2)}" stroke="var(--ink-soft)" stroke-dasharray="5 5" opacity=".6"/>`;
    }).join('');
    const placed = pts.map((p) => { const r = 4 + Math.sqrt(p.price / 800) * 3, cx = X(p.X), cy = Y(p.Y); return { x0: cx - r, x1: cx + r, y0: cy - r, y1: cy + r }; });
    const dots = pts.sort((a, b) => a.ts - b.ts).map((p) => {
      const r = 4 + Math.sqrt(p.price / 800) * 3;
      const cx = X(p.X), cy = Y(p.Y);
      let lab = '';
      if (labelled.has(p.cls)) {
        const tw = p.name.length * 6.3;
        const cands = [[cx + r + 4, cy + 4, 'start'], [cx - r - 4, cy + 4, 'end'], [cx, cy - r - 6, 'middle'], [cx, cy + r + 14, 'middle'], [cx - r - 2, cy - r - 4, 'end'], [cx + r + 2, cy - r - 4, 'start'], [cx - r - 2, cy + r + 12, 'end'], [cx + r + 2, cy + r + 12, 'start']];
        for (const c2 of cands) {
          const x0 = c2[2] === 'start' ? c2[0] : c2[2] === 'end' ? c2[0] - tw : c2[0] - tw / 2;
          const bx = { x0, x1: x0 + tw, y0: c2[1] - 11, y1: c2[1] + 3 };
          if (bx.x0 < L || bx.x1 > W || placed.some((q) => bx.x0 < q.x1 && bx.x1 > q.x0 && bx.y0 < q.y1 && bx.y1 > q.y0)) continue;
          placed.push(bx); lab = `<text x="${c2[0]}" y="${c2[1]}" text-anchor="${c2[2]}" class="lb${p.cls === top ? ' topl' : ''}">${esc(p.name)}</text>`; break;
        }
      }
      return `<g class="dot" data-item="${esc(p.cls)}" style="cursor:pointer;opacity:${p.inCap ? 1 : 0.3}"><title>${esc(p.name)} (${fmt(p.price)} âmes) : dégâts ${pct(p.dDps)}, survie ${pct(p.dEhp)}${p.inCap ? '' : ' (trop cher pour cette étape)'}${p.clipped ? ' (hors graphique, placé au bord)' : ''}</title>
        <circle cx="${cx}" cy="${cy}" r="${r + 5}" fill="transparent"/>
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="${COL[p.slot]}" stroke="${p.cls === top ? 'var(--label)' : 'var(--paper)'}" stroke-width="${p.cls === top ? 3 : 1.5}"/>
        ${p.active ? `<circle cx="${cx}" cy="${cy}" r="${r + 3}" fill="none" stroke="var(--label)" stroke-width="1" stroke-dasharray="2 2"/>` : ''}${lab}</g>`;
    }).join('');
    return `<div class="card" style="margin-bottom:12px">
      <div class="chips" style="margin-bottom:6px"><button class="chip ${perK ? 'on' : ''}" data-chartmode="perk">Gain pour 1000 âmes</button><button class="chip ${!perK ? 'on' : ''}" data-chartmode="raw">Gain brut</button>
        <span class="legend"><i style="background:var(--weapon)"></i>Arme <i style="background:var(--vitality)"></i>Vitalité <i style="background:var(--spirit)"></i>Spirit <span class="muted">· taille = prix · pointillé autour = actif · pâle = trop cher pour l'étape</span></span></div>
      <svg class="chart wide" viewBox="0 0 ${W} ${H}" role="img" aria-label="Items placés selon leurs gains en dégâts et en survie">
        ${grid}${iso}
        <line x1="${X(0)}" x2="${X(0)}" y1="${T}" y2="${H - B}" stroke="var(--ink-soft)"/><line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--ink-soft)"/>
        <text x="${(L + W - R) / 2}" y="${H - 8}" text-anchor="middle" class="ax t">Dégâts en plus ${perK ? 'pour 1000 âmes' : ''} →</text>
        <text x="14" y="${(T + H - B) / 2}" text-anchor="middle" class="ax t" transform="rotate(-90 14 ${(T + H - B) / 2})">Survie en plus ${perK ? 'pour 1000 âmes' : ''} →</text>
        ${dots}
      </svg>
      <p class="note" style="margin:4px 0 0">Plus un item est loin en haut à droite, mieux c'est. Les pointillés relient les items de même valeur selon ta priorité dégâts/survie (sans compter le tempo ni les victoires des joueurs, que « Mon choix » prend en compte). Clique un point pour sa fiche. Mon choix est entouré de noir.</p></div>`;
  }

  // Ordre d'achat : item 1, puis 2, puis 3…
  function pathBlock(r) {
    const style = ['ad', 'ap', 'hybride'].includes(S.style) ? S.style : 'auto';
    const autoDmg = E.autoDamageType(S.heroId);
    const steps = E.buildPath(S, S.ctx, { steps: 10, style });
    if (!steps.length) return '';
    const pl = E.playerSlotShare(S.heroId);
    const spiritSouls = steps.filter((x) => x.slot === 'spirit').reduce((a, x) => a + x.price, 0) / Math.max(1, steps.reduce((a, x) => a + x.price, 0));
    const warn = pl && pl.spirit > 0.55 && spiritSouls < 0.3
      ? `<p class="banner" style="margin:6px 0">⚠ Les joueurs mettent ${fmt(pl.spirit * 100)} % de leurs âmes en spirit sur ce héros, l'outil beaucoup moins. Les sorts sont calculés de façon générique (dégâts, soins et contrôles, mais pas les effets spéciaux), donc le spirit peut être sous-estimé ici. Regarde aussi l'onglet « Joueurs ».</p>`
      : '';
    return `<div class="path">
      <div class="section-title" style="margin-top:4px"><span class="t">Ordre d'achat conseillé</span><hr></div>
      <div class="group" style="margin:0 0 8px"><div class="lbl">Dégâts du build</div><div class="chips"><button class="chip ${style === 'auto' ? 'on' : ''}" data-style="auto">Auto : ${esc(E.STYLES[autoDmg].label)}</button>${Object.entries(E.STYLES).map(([k, v]) => `<button class="chip ${style === k ? 'on' : ''}" data-style="${k}">${v.label}</button>`).join('')}<button class="chip" data-compare="1">Comparer</button></div>
        <p class="note" style="margin:4px 0 0">Ton profil (${esc(E.ARCHETYPES[r.ctx.archetype] ? E.ARCHETYPES[r.ctx.archetype].label : '')}) décide combien de survie prendre ; ici tu choisis seulement le type de dégâts. Auto = ce que les joueurs font sur ${esc(E.idx.heroById.get(S.heroId).name)}.</p></div>
      ${ui.compare ? compareBlock() : ''}
      ${style === 'auto' || style === 'ad' ? warn : ''}
      <ol class="steps">${steps.map((st) => {
        const it = itemBy(st.cls);
        return `<li class="step">
          <div class="num">${st.n}</div>
          ${itemIcon(it, 48)}
          <div>
            <div class="name">${esc(st.name)} <span class="tag">${fmt(st.price)}</span>
              ${st.replaces.length ? `<small class="muted">améliore ${esc(st.replaces.map((x) => itemBy(x).name).join(', '))}</small>` : ''}
              ${st.sell ? `<small class="down">revends ${esc(st.sellName)} (+${fmt(st.refund)})</small>` : ''}
              <span class="badge ${st.status.code}" title="${esc(st.status.why)}">${STATUS_FR[st.status.code]}</span></div>
            <div class="story">${(st.story.length ? st.story : ['effet non chiffré']).slice(0, 2).map((t) => `<div>• ${esc(t)}</div>`).join('')}</div>
          </div>
          <div class="score"><b class="${st.dDps > 0.001 ? 'up' : ''}">${st.dDps > 0.001 ? pct(st.dDps) : ''}</b><small>${st.dDps > 0.001 ? 'de dégâts' : ''}</small><small>${st.dEhp > 0.001 ? `survie ${pct(st.dEhp)}` : ''}</small><small>${fmt(st.cumul)} âmes au total</small></div>
        </li>`;
      }).join('')}</ol>
      <p class="note">Calculé pour ton héros et son profil de combat (à gauche). Chaque étape part de la précédente. Un item moins cher arrive plus tôt : à rentabilité égale, l'ordre le place avant. Plus la partie avance, plus un emplacement vaut cher : l'ordre évite de remplir ton build de petits items. Le farm et la tenue en lane ne sont pas encore comptés. ${steps[0] && S.items.length === 0 ? '' : ''}Quand tu achètes, ajoute l'item à ton build : l'ordre se recalcule.</p>
      <div class="quick"><button data-own="${esc(steps[0].cls)}">J'ai acheté ${esc(steps[0].name)}</button></div>
    </div>`;
  }

  // Nuage dégâts (horizontal) × survie (vertical). Les courbes en pointillés relient les builds de même
  // puissance en duel (dégâts × survie constant) : un point au-dessus d'une courbe la bat.
  function styleChart(rows, best) {
    const W = 560, H = 300, L = 58, R = 16, Tp = 14, B = 40;
    const xMax = best.total * 1.12, yMax = best.ehp * 1.12;
    const X = (v) => L + (v / xMax) * (W - L - R), Y = (v) => H - B - (v / yMax) * (H - Tp - B);
    const iso = [1, 0.75, 0.5].map((lvl) => {
      const pts = [];
      for (let k = 0; k <= 60; k++) {
        const x = xMax * (0.06 + 0.94 * k / 60);
        const y = lvl * best.duel * rows[0].T / x; // duel = (dégâts / T) × PV effectifs
        if (y <= yMax * 1.02) pts.push(`${X(x).toFixed(1)},${Y(Math.min(y, yMax)).toFixed(1)}`);
      }
      const lx = xMax * 0.99, ly = lvl * best.duel * rows[0].T / lx;
      return `<polyline points="${pts.join(' ')}" fill="none" stroke="var(--ink-soft)" stroke-width="1.5" stroke-dasharray="4 4" opacity=".7"/>
        ${ly <= yMax ? `<text x="${X(lx)}" y="${Y(ly) + 14}" text-anchor="end" class="ax">duel ${lvl * 100}</text>` : ''}`;
    }).join('');
    const ticks = (max, n) => Array.from({ length: n + 1 }, (_, k) => max * k / n);
    const grid = ticks(yMax, 4).map((v) => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--paper-edge)" stroke-width="1" opacity=".6"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" class="ax">${fmt(v)}</text>`).join('')
      + ticks(xMax, 4).map((v) => `<text x="${X(v)}" y="${H - B + 16}" text-anchor="middle" class="ax">${fmt(v)}</text>`).join('');
    // étiquettes : on essaie à droite, à gauche, au-dessus, en dessous, et on garde la première place libre
    const pts = rows.map((x) => ({ x, cx: X(x.total), cy: Y(x.ehp) }));
    const boxes = pts.map((p) => ({ x0: p.cx - 7, x1: p.cx + 7, y0: p.cy - 7, y1: p.cy + 7 }));
    const hit = (bx) => boxes.some((o) => bx.x0 < o.x1 && bx.x1 > o.x0 && bx.y0 < o.y1 && bx.y1 > o.y0) || bx.x0 < L || bx.x1 > W - 2 || bx.y0 < 0 || bx.y1 > H - B;
    const dots = pts.sort((p, q) => q.cy - p.cy).map(({ x, cx, cy }) => {
      const top = x.duel >= best.duel * 0.999;
      const text = `${x.label} · ${fmt(x.duel / best.duel * 100)}`;
      const tw = text.length * 6.6 + 4;
      const cands = [[cx + 10, cy + 4, 'start'], [cx - 10, cy + 4, 'end'], [cx, cy - 12, 'middle'], [cx, cy + 20, 'middle'], [cx + 10, cy - 12, 'start'], [cx - 10, cy + 20, 'end']];
      let pick = cands[0];
      for (const c of cands) {
        const x0 = c[2] === 'start' ? c[0] : c[2] === 'end' ? c[0] - tw : c[0] - tw / 2;
        const bx = { x0, x1: x0 + tw, y0: c[1] - 11, y1: c[1] + 3 };
        if (!hit(bx)) { pick = c; boxes.push(bx); break; }
      }
      return `<g class="dot"><title>${esc(x.label)} : ${fmt(x.total)} dégâts, ${fmt(x.ehp)} PV effectifs, duel ${fmt(x.duel / best.duel * 100)}</title>
        <circle cx="${cx}" cy="${cy}" r="12" fill="transparent"/>
        <circle cx="${cx}" cy="${cy}" r="${top ? 7 : 5.5}" fill="${top ? 'var(--weapon)' : 'var(--ink)'}" stroke="var(--paper)" stroke-width="2"/>
        <text x="${pick[0]}" y="${pick[1]}" text-anchor="${pick[2]}" class="lb">${esc(text)}</text></g>`;
    }).join('');
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Dégâts et survie de chaque style de build">
      ${grid}${iso}
      <line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" stroke="var(--ink-soft)"/><line x1="${L}" x2="${L}" y1="${Tp}" y2="${H - B}" stroke="var(--ink-soft)"/>
      <text x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle" class="ax t">Dégâts en ${rows[0].T} s →</text>
      <text x="14" y="${(Tp + H - B) / 2}" text-anchor="middle" class="ax t" transform="rotate(-90 14 ${(Tp + H - B) / 2})">PV effectifs →</text>
      ${dots}</svg>
      <p class="note" style="margin:2px 0 8px">À droite = plus de dégâts, en haut = plus de survie. Chaque pointillé relie les builds de même force en duel : plus un point est loin vers le coin en haut à droite, mieux c'est.</p>`;
  }

  function compareBlock() {
    const rows = E.compareStyles(S, S.ctx, 20000);
    const best = { total: Math.max(...rows.map((x) => x.total)), ehp: Math.max(...rows.map((x) => x.ehp)), cc: Math.max(...rows.map((x) => x.cc)), heal: Math.max(...rows.map((x) => x.heal)), duel: Math.max(...rows.map((x) => x.duel)) };
    const delta = (v, b) => (b > 0 && v < b * 0.995 ? ` <small class="down">${fmt((v / b - 1) * 100)} %</small>` : (b > 0 ? ' <small class="up">max</small>' : ''));
    return `<div class="card" style="margin-bottom:10px"><h3>Arme, Spirit ou Hybride, avec ton profil de combat (environ 20 000 âmes d'achats chacun)</h3>
      ${styleChart(rows, best)}
      <div class="scroll"><table class="t"><thead><tr><th>Dégâts du build</th><th class="n">Âmes</th><th class="n">Duel</th><th class="n">Dégâts en ${rows[0].T} s</th><th class="n">PV effectifs</th><th class="n">Contrôle</th><th class="n">Soins</th><th class="n">Tue la cible en</th><th>Premiers achats</th></tr></thead><tbody>
      ${rows.map((x) => `<tr><td><button class="btn small ghost" data-style="${x.key}" style="padding:2px 8px">${esc(x.label)}</button></td><td class="n">${fmt(x.souls)}</td>
        <td class="n"><b>${fmt(x.duel / best.duel * 100)}</b>${delta(x.duel, best.duel)}</td>
        <td class="n">${fmt(x.total)}${delta(x.total, best.total)}</td><td class="n">${fmt(x.ehp)}${delta(x.ehp, best.ehp)}</td><td class="n">${fmt(x.cc, 1)} s${x.slow > 0.5 ? ` <small class="muted">+${fmt(x.slow, 1)} s ralenti</small>` : ''}</td><td class="n">${fmt(x.heal)}${delta(x.heal, best.heal)}</td><td class="n">${fmt(x.ttk, 1)} s</td>
        <td><small>${esc(x.path.slice(0, 4).map((st) => st.name).join(' > '))}</small></td></tr>`).join('')}
      </tbody></table></div>
      <p class="note"><b>Duel</b> = dégâts par seconde × PV effectifs, ramené à 100 pour le meilleur choix. En 1 contre 1, celui qui a le plus grand produit gagne : −30 % de dégâts se compensent par +43 % de survie, pas par +30 %. Les écarts en % (en rouge) se lisent par rapport au meilleur de la colonne. Ça ne mesure pas le rôle en équipe (encaisser pour les autres, contrôler, soigner les alliés). Contrôle = secondes où la cible est étourdie, immobilisée ou endormie (compte pour moitié). Soins = tout ce que tu récupères pendant le combat (sorts, items, vol de vie, régénération). Même budget, mêmes réglages. Les sorts sont calculés de façon générique (dégâts, soins, contrôles) : les effets spéciaux (zones, cumuls, invocations) restent approximatifs, un écart faible ne tranche pas.</p></div>`;
  }

  // Encadré « conseil » : quoi acheter et pourquoi, sans clic.
  function verdict(now, later, r) {
    const best = now[0] || later[0];
    if (!best) return '';
    const it = itemBy(best.cls);
    const alt = (now[0] ? now : later).slice(1, 3);
    const altTxt = alt.map((a) => {
      const diff = [];
      if (a.dDps > best.dDps + 0.005) diff.push(`plus de dégâts (${pct(a.dDps)})`);
      if (a.dEhp > best.dEhp + 0.005) diff.push(`plus de survie (${pct(a.dEhp)})`);
      if (a.price > best.price) diff.push(`plus cher (${fmt(a.price)})`);
      if (a.price < best.price) diff.push(`moins cher (${fmt(a.price)})`);
      return `<li><b>${esc(a.name)}</b> : ${diff.length ? diff.join(', ') : 'proche'}, mais moins rentable par âme.</li>`;
    }).join('');
    const when = now[0] ? `Avec tes ${fmt(S.souls)} âmes, achète` : `Rien d'achetable avec ${fmt(S.souls)} âmes. Dans ~${fmt(best.wait, 1)} min, achète`;
    return `<div class="verdict">
      ${itemIcon(it, 64)}
      <div>
        <div class="v-title">${when} <b>${esc(best.name)}</b> <span class="tag">${fmt(best.price)}</span></div>
        <div class="v-gain">${best.dmgGain >= 0.5 ? `+${fmt(best.dmgGain)} dégâts en ${r.ctx.T} s (${pct(best.dDps)})` : ''}${best.dmgGain >= 0.5 && best.ehpGain >= 0.5 ? ' · ' : ''}${best.ehpGain >= 0.5 ? `+${fmt(best.ehpGain)} PV effectifs (${pct(best.dEhp)})` : ''}</div>
        <div class="v-why"><b>Parce que :</b><ul>${(best.story.length ? best.story : ['effet non chiffré ici']).slice(0, 4).map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>
        ${altTxt ? `<div class="v-alt"><b>Les autres options :</b><ul>${altTxt}</ul></div>` : ''}
        ${best.status.code !== 'ok' ? `<p class="note" style="margin:4px 0 0">⚠ ${esc(best.status.why)}.</p>` : ''}
        ${now[0] ? `<button class="btn small buy" data-buy="${esc(best.cls)}" style="margin-top:6px">Acheter (−${fmt(best.price)} âmes)</button>` : ''}
      </div>
    </div>`;
  }

  function whyBlock(x) {
    const it = itemBy(x.cls);
    const proc = E.PROCS[x.cls];
    const reasons = x.reasons.length ? x.reasons : ['Aucun effet chiffré sur les dégâts ou la survie dans ce contexte.'];
    return `<div class="why">
      <ul>${reasons.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      ${proc && proc.note ? `<p class="note" style="margin:6px 0 0">Effet : ${esc(proc.note)}</p>` : ''}
      ${x.status.code !== 'ok' ? `<p class="note" style="margin:4px 0 0">⚠ ${esc(x.status.why)}.</p>` : ''}
      ${gameTipHtml(it)}
      <div class="acts">
        <button class="btn small buy" data-buy="${esc(x.cls)}">Acheter (−${fmt(x.price)} âmes)</button>
        <button class="btn small ghost" data-own="${esc(x.cls)}">Je l'ai déjà</button>
      </div>
    </div>`;
  }

  function viewSell(hero, r) {
    if (!S.items.length) return '<div class="title-strip">REVENDRE<small>VENDRE POUR MIEUX ACHETER</small></div><p class="note">Ajoute d\'abord les items que tu possèdes.</p>';
    const opts = E.sellOptions(S, S.ctx, 12);
    return `<div class="board-head"><div class="title-strip">REVENDRE<small>50 % REMBOURSÉS · 100 % DANS LA ZONE DU SHOP</small></div>${headSummary(r)}</div>
      <p class="note">Revendre rend la moitié du prix (le prix entier si tu revends sans avoir quitté le shop) et retire l'item de ton bonus d'investissement. Une amélioration (chaîne d'items) ne fait rien perdre : elle est toujours proposée dans « Acheter » avec son prix réduit.</p>
      ${opts.length ? `<div class="rank">${opts.map((o) => `<div class="row">
        <div class="pos">↻</div>
        ${itemIcon(itemBy(o.sell), 48)}
        <div><div class="name">Vendre ${esc(o.sellName)} → acheter ${esc(o.buyName)}</div>
          <div class="sub"><span>+${fmt(o.refund)} rendues, ${fmt(o.lost)} perdues</span><span class="tag">${fmt(o.price)}</span></div>
          <div class="sub">Dégâts ${pct(o.dDps, 1)} · Survie ${pct(o.dEhp, 1)}</div></div>
        <div class="score"><b>${fmt(o.value * 100, 1)}</b><small>gain net</small></div>
      </div>`).join('')}</div>` : '<p class="note">Aucune revente rentable avec tes âmes actuelles.</p>'}`;
  }

  // Sorts : une grande carte par sort, avec tout le détail.
  const fmtN = (v) => (Number.isFinite(v) ? v.toLocaleString('fr-FR', { maximumFractionDigits: 3 }) : '');
  const humanize = (k) => k.replace(/^Ability/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
  const unitOf = (p, k) => (p && p.pct) || /Percent|Pct/.test(k) ? ' %' : (p && p.m) ? ' m' : (p && /cooldown|duration|cast/.test(p.c || '')) || /Duration|Cooldown|Time|Delay/.test(k) ? ' s' : '';
  function viewSpells(hero, r) {
    const rk = lastRank && lastRank.before.hero.id === hero.id ? lastRank : E.rank(S, S.ctx);
    const cards = r.abilities.map((a, k) => {
      const ab = hero.abilities[k];
      const tier = S.abilityTiers[k] ?? 0;
      // toutes les valeurs : celles du sort + celles que les améliorations ajoutent
      const keys = new Set(Object.keys(ab.props).filter((x) => ab.props[x].l && ab.props[x].v !== 0 && ab.props[x].v !== -1));
      ab.upgrades.forEach((u) => u.forEach((x) => keys.add(x.name)));
      const lineByKey = new Map(a.lines.map((l) => [l.key, l]));
      const rows = [...keys].map((key) => {
        const p = ab.props[key];
        const label = (p && p.l) || humanize(key);
        const unit = unitOf(p, key);
        const tiers = [0, 1, 2].map((t) => {
          const u = (ab.upgrades[t] || []).find((x) => x.name === key);
          if (!u || u.bonus === null) return '';
          const pre = u.kind === 'EAddToScale' ? 'bonus +' : u.kind === 'EMultiplyBase' || u.kind === 'EMultiplyScale' ? '×' : u.bonus > 0 ? '+' : '';
          return `<span class="${t < tier ? 'up' : ''}">${pre}${fmtN(u.bonus)}${u.kind === 'EAddToScale' ? '' : unit}</span>`;
        });
        const l = lineByKey.get(key);
        const scale = p && p.ss ? `+ ${fmtN(p.ss)} × ${l && l.statL ? l.statL : (p.st === 'EBaseWeaponDamageIncrease' ? '% dégâts d\'arme' : p.st === 'ELevelUpBoons' ? 'niveaux' : 'spirit')}` : '';
        const now = l ? `${fmt(l.value, 1)}${l.perSec ? ' /s' : ''}` : '';
        return `<tr><td>${esc(label)}</td><td class="n">${p ? fmtN(p.v) + unit : '—'}</td><td><small>${esc(scale)}</small></td>${tiers.map((x) => `<td class="n">${x}</td>`).join('')}<td class="n"><b>${now}</b></td></tr>`;
      }).join('');
      const best = rk.list.filter((x) => x.affordable || x.wait < 6)
        .map((x) => ({ x, d: x.abilityDelta[k].before > 0 ? x.abilityDelta[k].after / x.abilityDelta[k].before - 1 : 0 }))
        .filter((o) => o.d > 0.005).sort((a2, b2) => b2.d / Math.max(1, b2.x.price) - a2.d / Math.max(1, a2.x.price)).slice(0, 5);
      const stat = (l, v) => `<div class="stat"><span>${l}</span><b>${v}</b></div>`;
      return `<div class="card spell" id="spell-${k}">
        <div class="spell-head">${a.img ? `<img src="${esc(a.img)}" alt="">` : ''}<div>
          <h3 style="margin:0">${esc(a.name)} <small class="muted">${a.isUlt ? 'ultime' : 'sort ' + (k + 1)}</small></h3>
          <div class="pips" style="justify-content:flex-start">${[1, 2, 3].map((n) => `<button class="${tier >= n ? 'on' : ''}" data-tier="${k}:${n}" aria-label="Palier ${n}"></button>`).join('')} <small class="muted">&nbsp;améliorations achetées : ${tier}/3</small></div>
        </div></div>
        ${ab.desc ? `<p class="spell-desc">${esc(ab.desc)}</p>` : ''}
        <div class="spell-grid">
          <div>
            <h4>Toutes les valeurs</h4>
            <div class="scroll"><table class="t"><thead><tr><th>Valeur</th><th class="n">Base</th><th>Monte avec</th><th class="n">Amél. 1</th><th class="n">Amél. 2</th><th class="n">Amél. 3</th><th class="n">Chez toi</th></tr></thead><tbody>${rows}</tbody></table></div>
            <p class="note">Les améliorations en vert sont celles que tu as achetées. « bonus + » = la valeur monte plus avec le spirit.</p>
          </div>
          <div>
            <h4>Ce que ça donne en combat (${r.ctx.T} s)</h4>
            ${stat('Dégâts par lancer', fmt(a.perCast))}
            ${a.perCastBullet ? stat('dont dégâts de type balle', fmt(a.perCastBullet)) : ''}
            ${stat('Recharge', a.cd ? `${fmt(a.cdEff, 1)} s${a.cdr ? ` (−${fmt(a.cdr * 100)} %)` : ''}` : '—')}
            ${a.charges > 1 ? stat('Charges', a.charges) : ''}
            ${a.duration ? stat('Durée', `${fmt(a.duration, 1)} s`) : ''}
            ${stat('Lancers pendant le combat', a.casts)}
            ${stat('Dégâts au total', fmt(a.raw))}
            ${a.cc.hard ? stat('Étourdit / immobilise', `${fmt(a.cc.hard, 2)} s`) : ''}
            ${a.cc.sleep ? stat('Endort', `${fmt(a.cc.sleep, 2)} s`) : ''}
            ${a.cc.slowPct ? stat('Ralentit', `−${fmt(a.cc.slowPct * 100)} % pendant ${fmt(a.cc.slowTime, 1)} s`) : ''}
            ${a.heal.flat || a.heal.regen || a.heal.fromDmg ? stat('Soin', [a.heal.flat ? fmt(a.heal.flat) + ' par lancer' : '', a.heal.regen ? fmt(a.heal.regen, 1) + ' PV/s' : '', a.heal.fromDmg ? fmt(a.heal.fromDmg * 100) + ' % des dégâts' : ''].filter(Boolean).join(', ')) : ''}
            ${a.barrier ? stat('Barrière', fmt(a.barrier)) : ''}
            ${!a.perCast && !a.cc.hard && !a.cc.sleep && !a.cc.slowPct && !a.heal.flat && !a.heal.regen && !a.barrier ? '<p class="note">Effet non chiffré par l\'outil (déplacement, invisibilité, effet spécial…).</p>' : ''}
            ${best.length ? `<h4 style="margin-top:10px">Meilleurs achats pour ce sort</h4><p class="note" style="margin:0 0 4px">Dégâts de ${esc(a.name)} sur tout le combat, avant → après l'achat. Clique un item pour sa fiche.</p>${best.map((o) => `<button class="stat itembtn" data-item="${esc(o.x.cls)}"><span>${esc(o.x.name)} <small class="muted">${fmt(o.x.price)}</small></span><b><small class="muted">${fmt(o.x.abilityDelta[k].before)} → ${fmt(o.x.abilityDelta[k].after)}</small> <span class="up">${pct(o.d)}</span></b></button>`).join('')}` : ''}
          </div>
        </div>
      </div>`;
    }).join('');
    return `<div class="board-head"><div class="title-strip">SORTS<small>TOUT LE DÉTAIL</small></div>${headSummary(r)}</div>
      <p class="note">Hypothèse : chaque sort est relancé dès qu'il est prêt et touche ${fmt(S.ctx.abilityHit * 100)} % du temps. Les effets spéciaux (zones, cumuls, invocations) peuvent être sous-estimés : à vérifier en sandbox.</p>
      <div class="spells">${cards}</div>`;
  }

  function viewStats(hero, r) {
    const s = r.stats;
    const row = (l, v) => `<div class="stat"><span>${l}</span><b>${v}</b></div>`;
    return `<div class="board-head"><div class="title-strip">STATS FINALES<small>${esc(hero.name.toUpperCase())} · NIVEAU ${r.level}</small></div>${headSummary(r)}</div>
      <div class="grid2">
        <div class="card"><h3>Arme</h3>
          ${row('Dégâts par balle', `${fmt(s.perBullet, 2)} (base ${fmt(s.baseBullet, 2)})`)}
          ${row('Bonus de dégâts d\'arme', pct(s.weaponPct))}
          ${row('Cadence', pct(s.fireRatePct))}
          ${row('Chargeur', `${s.clip} balles`)}
          ${row('Rechargement', `${fmt(s.reload, 2)} s`)}
          ${row('Temps pour vider le chargeur', `${fmt(s.magTime, 2)} s`)}
          ${row('DPS en rafale (100 % touché)', fmt(s.burstDps, 1))}
          ${row('DPS soutenu (avec rechargement)', fmt(s.sustainedDps, 1))}
          ${row(`Baisse avec la distance (${r.ctx.distM} m)`, `× ${fmt(s.falloff, 2)}`)}
          ${row('Multiplicateur tir à la tête', `× ${fmt(s.crit, 2)}`)}
        </div>
        <div class="card"><h3>Survie</h3>
          ${row('PV max', fmt(s.maxHp))}
          ${row('Résistance balles', `${fmt(s.bulletRes * 100, 1)} %`)}
          ${row('Résistance spirit', `${fmt(s.spiritRes * 100, 1)} %`)}
          ${row('Régénération', `${fmt(s.regen, 1)} PV/s`)}
          ${row('Vol de vie balles', `${fmt(s.bulletLs * 100)} %`)}
          ${row('Vol de vie spirit', `${fmt(s.spiritLs * 100)} %`)}
          ${row(`Soins pendant ${r.ctx.T} s`, fmt(r.totals.heal))}
          ${row('Barrières', fmt(r.totals.barrier))}
          ${row('PV effectifs sur le combat', fmt(r.totals.ehp))}
          ${s.enemyDmgReduction ? row('Dégâts de la cible réduits', `${fmt(s.enemyDmgReduction * 100)} %`) : ''}
        </div>
        <div class="card"><h3>Spirit et sorts</h3>
          ${row('Puissance spirituelle', fmt(s.spirit, 1))}
          ${row('Réduction de temps de recharge', `${fmt(s.cdr * 100, 1)} %`)}
          ${row('Durée des sorts', pct(s.durationPct))}
          ${row('Amplification spirit (moyenne)', pct(s.spiritAmp))}
          ${row('Armure balles de la cible réduite', `${fmt(s.bulletShred * 100, 1)} %`)}
          ${row('Résistance spirit de la cible réduite', `${fmt(s.spiritShred * 100, 1)} %`)}
        </div>
        <div class="card"><h3>Contrôles et soins sur ${r.ctx.T} s</h3>
          ${row('Étourdi / immobilisé', `${fmt(r.cc.hard, 1)} s`)}
          ${row('Endormi (se réveille aux dégâts)', `${fmt(r.cc.sleep, 1)} s`)}
          ${row('Ralenti', `${fmt(r.cc.slowTime, 1)} s${r.cc.slowPct ? ` (−${fmt(r.cc.slowPct * 100)} % en moyenne)` : ''}`)}
          ${row('Silence', `${fmt(r.cc.silence, 1)} s`)}
          ${row('Précision grâce aux contrôles', `${fmt(r.ctx.accuracy * 100)} % → ${fmt(r.cc.accuracy * 100)} %`)}
          ${row('Soins des sorts', fmt(r.abilityHeal))}
          ${row('Soins au total (sorts, items, vol de vie, régénération)', fmt(r.totals.heal))}
          <p class="note">Une cible contrôlée ne riposte pas (tes PV effectifs montent) et se fait toucher plus facilement (ta précision monte).</p>
        </div>
        <div class="card"><h3>Dégâts sur ${r.ctx.T} s</h3>
          ${row('Arme', fmt(r.totals.weapon))}
          ${row('Sorts', fmt(r.totals.abilities))}
          ${r.procs.filter((p) => p.bullet + p.spirit > 0.5).map((p) => row(esc(p.name), fmt(p.bullet + p.spirit))).join('')}
          ${row('<b>Total</b>', fmt(r.totals.total))}
          ${row('Déplacement', `${s.moveSpeed ? '+' + fmt(s.moveSpeed, 2) + ' m/s' : '—'}`)}
          ${row('Endurance', s.stamina ? '+' + s.stamina : '—')}
        </div>
      </div>`;
  }

  // Joueurs : mon avis sur chaque item, en croisant les achats et victoires des joueurs avec le calcul.
  const VERDICT_ORDER = ['pepite', 'sur', 'papier', 'joueurs', 'bon', 'contre', 'piege', 'neutre', 'faible'];
  function viewPlayers(hero, r) {
    const m = S.wrMinute === undefined ? 9 : S.wrMinute;
    const ins = E.playerInsights(S, S.ctx, m);
    const share = E.playerSlotShare(hero.id);
    const pop = G.popular;
    const filt = S.vfilter || 'all';
    const counts = {};
    for (const x of ins.rows) counts[x.verdict.code] = (counts[x.verdict.code] || 0) + 1;
    let rows = ins.rows.filter((x) => filt === 'all' || x.verdict.code === filt);
    rows.sort((a, b) => VERDICT_ORDER.indexOf(a.verdict.code) - VERDICT_ORDER.indexOf(b.verdict.code) || b.delta - a.delta);
    const chip = (v, l) => `<button class="chip ${m === v ? 'on' : ''}" data-wrmin="${v === null ? 'all' : v}">${l}</button>`;
    const vchip = (code, l) => (code === 'all' || counts[code]) ? `<button class="chip ${filt === code ? 'on' : ''}" data-vfilter="${code}">${l}${code !== 'all' ? ` <small>${counts[code]}</small>` : ''}</button>` : '';
    const LABELS = { contre: 'Items de contre', pepite: 'Pépites', sur: 'Valeurs sûres', papier: 'Bons sur le papier', joueurs: 'Les joueurs les aiment', bon: 'Plutôt bons', piege: 'Pièges ?', neutre: 'Neutres', faible: 'Plutôt faibles' };
    const row = (x) => {
      const it = x.item;
      const open = ui.openItem === it.cls;
      const d = x.delta * 100;
      return `<div class="row ins" data-insrow="${esc(it.cls)}">
        ${itemIcon(it, 48)}
        <div>
          <div class="name" style="font-size:17px">${esc(it.name)} <span class="tag">${fmt(x.price)}</span> ${kindBadge(it)} <span class="vb v-${x.verdict.code}">${esc(x.verdict.label)}</span>${x.owned ? ' <span class="badge ok">dans ton build</span>' : ''}</div>
          <div class="story"><div>${esc(x.verdict.text)}</div></div>
          <div class="sub">${fmt(x.share * 100, 1)} % des achats · ${fmt(x.wr * 100, 1)} % de victoires (<span class="${d >= 0 ? 'up' : 'down'}">${d >= 0 ? '+' : ''}${fmt(d, 1)} points vs la moyenne</span>${x.reliable ? '' : ', écart trop petit pour conclure'}) · classement du calcul : ${x.pos ? x.pos + 'e sur ' + x.nModel : '—'}</div>
        </div>
        <div class="score"><small>dégâts ${pct(x.dDps)}</small><small>survie ${pct(x.dEhp)}</small></div>
        ${open ? `<div class="why">
          <b>Ce qu'il fait</b>
          ${gameTipHtml(it)}
          <b>Ce qu'il t'apporte maintenant</b> <small class="muted">(build actuel, vers ${fmt(m === null ? ins.nw / S.ctx.soulsPerMin : m, 0)} min)</small>
          <ul>${(x.story.length ? x.story : ['Rien de chiffrable sur les dégâts ou la survie.']).slice(0, 5).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
          <b>Mon avis</b>
          <p style="margin:2px 0">${esc(x.verdict.text)}${x.status.code === 'estime' ? ' Son effet est en partie estimé par le calcul.' : x.status.code !== 'ok' ? ` Attention : ${esc(x.status.why)}.` : ''}${x.sold > 0.6 ? ` Revendu dans ${fmt(x.sold * 100)} % des cas : c'est un item de passage.` : x.sold < 0.15 ? ' Rarement revendu : on le garde jusqu\'à la fin.' : ''}</p>
          <div class="acts">${x.owned ? '<span class="note">Déjà dans ton build.</span>' : `<button class="btn small buy" data-pick="${esc(it.cls)}">Je prends ${esc(it.name)}</button>`}</div>
        </div>` : ''}
      </div>`;
    };
    return `<div class="board-head"><div class="title-strip">AVIS SUR LES ITEMS<small>${esc(hero.name.toUpperCase())} · JOUEURS + CALCUL</small></div></div>
      <div class="group"><div class="lbl">Moment de la partie</div><div class="chips">${chip(null, 'Toute la partie')}${[2, 5, 9, 15, 25, 35].map((v) => chip(v, v + ' min')).join('')}</div></div>
      <div class="group"><div class="lbl">Afficher</div><div class="chips">${vchip('all', 'Tout')}${VERDICT_ORDER.map((c) => vchip(c, LABELS[c])).join('')}</div></div>
      <p class="note">${pop ? `Parties des ${pop.days} derniers jours (deadlock-api.com). ` : ''}Moyenne de ${esc(hero.name)} ${m === null ? 'sur la partie' : 'à ce moment'} : ${fmt((ins.base || 0) * 100, 1)} % de victoires ; chaque item est comparé à cette moyenne, au même moment. ${share ? `Les joueurs mettent ${fmt(share.weapon * 100)} % de leurs âmes en arme, ${fmt(share.vitality * 100)} % en vitalité, ${fmt(share.spirit * 100)} % en spirit. ` : ''}Clique un item pour le détail et pour le prendre.</p>
      <p class="note"><b>À garder en tête :</b> un item acheté quand on perd déjà (défense, secours) a un mauvais taux sans être mauvais ; un item de luxe acheté quand on gagne a un bon taux sans faire gagner. Mon avis croise ces chiffres avec le calcul pour limiter ce biais.</p>
      <div class="rank">${rows.map(row).join('') || '<p class="note">Rien dans cette catégorie.</p>'}</div>`;
  }

  // Taux de victoire par item, comparés à la moyenne du héros au même moment de la partie.
  function wrBlock(hero) {
    const m = S.wrMinute === undefined ? null : S.wrMinute;
    const res = E.itemWinRates(hero.id, m);
    if (!res.rows.length) return '';
    const minN = 1000;
    const rows = res.rows.filter((x) => x.n >= minN).sort((a, b) => b.delta - a.delta);
    const maxD = Math.max(0.01, ...rows.map((x) => Math.abs(x.delta)));
    const chip = (v, l) => `<button class="chip ${m === v ? 'on' : ''}" data-wrmin="${v === null ? 'all' : v}">${l}</button>`;
    return `<h3 style="margin-top:18px">Taux de victoire par item (${esc(hero.name)})</h3>
      <div class="chips" style="margin-bottom:6px">${chip(null, 'Toute la partie')}${[2, 5, 9, 15, 25, 35].map((v) => chip(v, v + ' min')).join('')}</div>
      <p class="note">Moyenne de ${esc(hero.name)} ${m === null ? 'sur toute la partie' : 'à ce moment'} : <b>${fmt(res.base * 100, 1)} %</b> de victoires (pondérée par les achats). L'écart compare chaque item à ce que ferait un achat moyen <b>au même moment</b>. « Fiable » = écart plus grand que le hasard (plus de 2 erreurs types). Au moins ${fmt(minN)} achats.</p>
      <p class="note"><b>Attention :</b> un bon taux ne prouve pas que l'item fait gagner. Les items défensifs ou de secours (Metal Skin, Knockdown…) sont souvent achetés quand on perd déjà, donc leur taux paraît mauvais. Les items de luxe sont achetés quand on gagne déjà.</p>
      <div class="scroll"><table class="t"><thead><tr><th>Item</th><th class="n">Achats</th><th class="n">Victoires</th><th>Écart vs moyenne</th><th class="n">Revendu</th><th>Fiable</th></tr></thead><tbody>
      ${rows.map((x) => `<tr><td><div class="mini"><img class="c-${x.item.slot}" src="${esc(x.item.img)}" alt="">${esc(x.item.name)} <small class="muted">${fmt(x.item.cost)}</small></div></td>
        <td class="n">${fmt(x.n)}</td><td class="n">${fmt(x.wr * 100, 1)} %</td>
        <td><div class="dbar"><span class="${x.delta >= 0 ? 'pos' : 'neg'}" style="width:${Math.abs(x.delta) / maxD * 50}%"></span></div><small class="${x.delta >= 0 ? 'up' : 'down'}">${x.delta >= 0 ? '+' : ''}${fmt(x.delta * 100, 1)} pts</small></td>
        <td class="n">${fmt(x.sold * 100)} %</td><td>${x.reliable ? 'oui' : '<span class="muted">non</span>'}</td></tr>`).join('')}
      </tbody></table></div>`;
  }

  let profilesCache = null;
  function viewHeroes() {
    const nw = S.heroNW;
    if (!profilesCache || profilesCache.nw !== nw) profilesCache = { nw, rows: E.heroProfiles(nw, S.ctx) };
    const rows = profilesCache.rows.slice().sort((a, b) => a.name.localeCompare(b.name));
    return `<div class="board-head"><div class="title-strip">PROFILS DES HÉROS<small>SANS ITEM · TEAMFIGHT 12 S</small></div></div>
      <div class="group"><div class="lbl">Moment de la partie</div><div class="chips">${[5000, 15000, 30000, 45000].map((v) => `<button class="chip ${nw === v ? 'on' : ''}" data-heronw="${v}">${fmt(v)} âmes</button>`).join('')}</div></div>
      <p class="note"><b>Style</b> : d'après où les joueurs mettent leurs âmes (arme ou spirit). <b>Modèle</b> : compare le gain de +40 spirit à celui de +30 % de dégâts d'arme (modèle générique des sorts, peut se tromper sur les kits spéciaux). <b>Solidité</b> : PV du héros comparés aux autres et part de vitalité achetée par les joueurs. <b>Joueurs</b> : où les joueurs mettent réellement leurs âmes (A/V/S = arme/vitalité/spirit).</p>
      <div class="scroll"><table class="t"><thead><tr><th>Héros</th><th>Rôle</th><th>Style</th><th>Modèle</th><th class="n">PV</th><th class="n">DPS arme</th><th class="n">Sorts / lancer</th><th class="n">+40 spirit</th><th class="n">+30 % arme</th><th>Joueurs A/V/S</th></tr></thead><tbody>
      ${rows.map((h) => `<tr><td><button class="btn small ghost" data-hero="${h.id}" style="border:0;padding:0"><span class="mini">${h.img ? `<img src="${esc(h.img)}" alt="">` : ''}${esc(h.name)}</span></button></td>
        <td>${esc(h.role)}</td><td>${esc(h.style)}</td><td>${esc(h.modelStyle)}</td><td class="n">${fmt(h.hp)}</td><td class="n">${fmt(h.weaponDps, 1)}</td><td class="n">${fmt(h.abilityBurst)}</td>
        <td class="n">${pct(h.spiritGain)}</td><td class="n">${pct(h.weaponGain)}</td>
        <td>${h.players ? `${fmt(h.players.weapon * 100)}/${fmt(h.players.vitality * 100)}/${fmt(h.players.spirit * 100)}` : '—'}</td></tr>`).join('')}
      </tbody></table></div>`;
  }

  const CHECKS = [
    ['Délai de rechargement', 'Vider le chargeur de Haze sans item, chronométrer du dernier tir au premier tir suivant. Le modèle suppose rechargement affiché + 0,25 s.'],
    ['Distances', 'Avec Haze, noter la distance (m) où les dégâts par balle commencent à baisser. Le modèle suppose 20 m (787 unités ÷ 39,37).'],
    ['Prix d\'une amélioration', 'Avec High-Velocity Rounds en poche, noter le prix affiché d\'Opening Rounds. Le modèle suppose 1600 − 800 = 800.'],
    ['Investissement après amélioration', 'Après High-Velocity → Opening Rounds, noter le bonus d\'arme affiché. Le modèle compte 1600 âmes investies.'],
    ['Empilement des résistances', 'Acheter deux items de résistance balles, noter le total affiché. Le modèle suppose 1 − (1 − a)(1 − b).'],
    ['Réduction de résistance', 'Toxic/Shredder sur une cible du sandbox : noter les dégâts par balle avant/après.'],
    ['Toxic Bullets', 'Compter les balles avant le déclenchement et les dégâts du poison sur une cible aux PV connus.'],
    ['Tesla Bullets', 'Dégâts d\'un éclair sur la cible, avec 0 et 50 spirit.'],
    ['Investissement vitalité', 'Acheter Extra Health (800) : noter les PV avant/après. Le modèle suppose +210 PV et +9 % de PV de base.'],
    ['Taux de déclenchement des accumulations', 'Toxic Bullets avec Haze : compter les balles qui touchent avant le poison. Le modèle suppose 100 ÷ 1,28 ≈ 78 balles.'],
    ['Valeur des contrôles (hypothèse)', 'Pendant un étourdissement la cible ne fait aucun dégât ; un sommeil compte pour moitié (il se rompt aux dégâts). Un ralentissement de 40 % pendant tout le combat fait monter ta précision d\'environ 20 % des balles ratées.'],
    ['Soins des sorts', 'Les soins de sorts sont comptés comme reçus par toi (même ceux qui soignent aussi les alliés).'],
    ['Puissance spirituelle par niveau', 'Noter la puissance spirituelle affichée sans item au niveau 10. Le modèle suppose +0,5 par niveau.'],
  ];
  function viewCheck() {
    const cov = E.coverage();
    const items = G.items.filter((i) => !i.legendary).map((i) => ({ i, st: E.itemStatus(i) })).filter((x) => x.st.code !== 'ok');
    return `<div class="board-head"><div class="title-strip">À VÉRIFIER<small>SANDBOX DU JEU</small></div></div>
      <p class="note">Items achetables : ${cov.total}. Effets calculés : ${cov.ok}. Estimés (hypothèses à vérifier) : ${cov.estime}. Utilitaires (pas de dégâts ni de survie) : ${cov.util}. Partiels : ${cov.partiel}. Non codés : ${cov.non}. Les items légendaires (9999) sont exclus.</p>
      <div class="card"><h3>Mesures à faire en sandbox</h3><ol>${CHECKS.map(([t, d]) => `<li><b>${esc(t)}</b> : ${esc(d)}</li>`).join('')}</ol>
      <p class="note">Envoie les chiffres relevés : ils deviennent des tests automatiques.</p></div>
      <div class="card" style="margin-top:12px"><h3>Items partiels ou utilitaires</h3>
        <div class="scroll"><table class="t"><tbody>${items.map(({ i, st }) => `<tr><td><div class="mini"><img class="c-${i.slot}" src="${esc(i.img)}" alt="">${esc(i.name)}</div></td><td><span class="badge ${st.code}">${STATUS_FR[st.code]}</span></td><td>${esc(st.why)}</td></tr>`).join('')}</tbody></table></div></div>`;
  }

  // ---------------------------------------------------------------- fenêtres
  function openShop() {
    const d = $('#dlg');
    const q = ui.shopQuery.trim().toLowerCase();
    const list = G.items.filter((i) => !i.legendary && (q ? i.name.toLowerCase().includes(q) : i.slot === S.shopSlot));
    const tiers = [[1, 800], [2, 1600], [3, 3200], [4, 6400]];
    const card = (i) => `<button class="icard ${i.slot} ${S.items.includes(i.cls) ? 'owned' : ''}" data-toggle="${esc(i.cls)}" title="${esc(i.name)}">
      ${i.img ? `<img src="${esc(i.img)}" alt="" loading="lazy">` : ''}${i.active ? '<span class="act">ACTIF</span>' : ''}<span class="nm">${esc(i.name)}</span></button>`;
    d.innerHTML = `<div class="paper">
      <div class="dlg-head">
        <div class="title-strip" style="font-size:20px">LA BOUTIQUE<small>ITEMS POSSÉDÉS</small></div>
        <div class="shop-tabs">${['weapon', 'vitality', 'spirit'].map((s) => `<button class="${s} ${S.shopSlot === s && !q ? 'on' : ''}" data-shopslot="${s}">${SLOT_FR[s]}</button>`).join('')}</div>
        <input type="search" id="shopq" placeholder="Chercher un item…" value="${esc(ui.shopQuery)}" aria-label="Chercher un item">
        <button class="btn" data-close="1">Fermer</button>
      </div>
      <p class="note" style="margin:0 0 10px">Clique un item pour l'ajouter ou le retirer de ton build (sans toucher à tes âmes). ${S.items.length}/${S.ctx.maxSlots} emplacements.</p>
      <div class="tiers">${tiers.map(([t, price]) => {
        const items = list.filter((i) => i.tier === t);
        if (!items.length) return '';
        return `<div class="tier t${t}"><span class="tag"><i class="soul"></i> ${price}</span><span class="tlabel">TIER ${t}</span><div class="cards">${items.map(card).join('')}</div></div>`;
      }).join('')}</div></div>`;
    if (!d.open) d.showModal();
    const inp = $('#shopq');
    if (ui.focusShop) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); ui.focusShop = false; }
  }
  function openHeroes() {
    const d = $('#dlg');
    const q = ui.heroQuery.trim().toLowerCase();
    d.innerHTML = `<div class="paper">
      <div class="dlg-head"><div class="title-strip" style="font-size:20px">HÉROS</div>
        <input type="search" id="heroq" placeholder="Chercher…" value="${esc(ui.heroQuery)}" aria-label="Chercher un héros"><button class="btn" data-close="1">Fermer</button></div>
      <div class="heroes">${G.heroes.filter((h) => !q || h.name.toLowerCase().includes(q)).map((h) => `<button class="hcard ${h.id === S.heroId ? 'on' : ''}" data-hero="${h.id}">${h.img ? `<img src="${esc(h.img)}" alt="" loading="lazy">` : ''}<span>${esc(h.name)}</span></button>`).join('')}</div></div>`;
    if (!d.open) d.showModal();
    if (ui.focusHero) { const i = $('#heroq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); ui.focusHero = false; }
  }
  // Fiche pour recréer le build dans l'éditeur du jeu (pas d'import possible : on recopie à la main).
  function openExport() {
    const d = $('#dlg');
    const hero = E.idx.heroById.get(S.heroId);
    const style = ['ad', 'ap', 'hybride'].includes(S.style) ? S.style : 'auto';
    const steps = E.buildPath(S, S.ctx, { steps: 16, style });
    const rc = E.compute(S, S.ctx).ctx;
    const dmgLabel = E.STYLES[style === 'auto' ? E.autoDamageType(S.heroId) : style].label;
    const profLabel = E.ARCHETYPES[rc.archetype] ? E.ARCHETYPES[rc.archetype].label : '';
    const owned = S.items.map((c) => itemBy(c)).filter(Boolean);
    const phases = [
      ['Début', (st) => st.cumul <= 4800],
      ['Milieu', (st) => st.cumul > 4800 && st.cumul <= 16000],
      ['Fin', (st) => st.cumul > 16000],
    ];
    const name = `${hero.name} · ${profLabel} ${dmgLabel} · Theorycraft`;
    const lines = [name, ''];
    if (owned.length) lines.push('Déjà acheté : ' + owned.map((i) => i.name).join(', '), '');
    const blocks = phases.map(([label, test]) => {
      const list = steps.filter(test);
      if (!list.length) return '';
      lines.push(label + ' :');
      list.forEach((st) => lines.push(`  ${st.n}. ${st.name} (${SLOT_FR[st.slot]}, ${st.cost})${st.sell ? ' : revendre ' + st.sellName : ''}`));
      lines.push('');
      return `<div class="card" style="margin-bottom:10px"><h3>${label}</h3><div class="cards">${list.map((st) => {
        const it = itemBy(st.cls);
        return `<div class="icard ${it.slot}" style="min-height:0"><span class="badge" style="background:var(--label);color:var(--label-ink)">${st.n}</span>${it.img ? `<img src="${esc(it.img)}" alt="">` : ''}<span class="nm">${esc(it.name)}</span><small>${SLOT_FR[it.slot]} · ${fmt(it.cost)}</small>${st.sell ? `<small class="down">revends ${esc(st.sellName)}</small>` : ''}</div>`;
      }).join('')}</div></div>`;
    }).join('');
    ui.exportText = lines.join('\n');
    const cats = phases.map(([label, test]) => ({ name: label, items: steps.filter(test).map((st) => itemBy(st.cls).id) })).filter((x) => x.items.length);
    if (owned.length) cats.unshift({ name: 'Déjà acheté', items: owned.map((i) => i.id) });
    ui.exportCode = E.buildCode({ heroId: hero.id, name, desc: 'Ordre d\'achat calculé par Atelier de Theorycraft (drnnk.github.io/deadlock-theorycraft)', categories: cats });
    d.innerHTML = `<div class="paper">
      <div class="dlg-head"><div class="title-strip" style="font-size:20px">RECRÉER EN JEU<small>${esc(hero.name.toUpperCase())}</small></div>
        <button class="btn buy" data-copycode="1">Copier le code pour le jeu</button><button class="btn" data-copy="1">Copier la liste</button><button class="btn" data-close="1">Fermer</button></div>
      <div class="card" style="margin-bottom:10px"><h3>Importer en 3 clics</h3><ol style="margin:4px 0 0;padding-left:20px">
        <li>Clique <b>Copier le code pour le jeu</b>.</li>
        <li>Dans Deadlock : <b>Héros</b> → ${esc(hero.name)} → <b>Builds</b> → <b>Nouveau build</b> (ou ouvre un build à remplacer).</li>
        <li>Dans l'éditeur, clique <b>Coller</b> (icône presse-papiers). Le build ouvert est remplacé par celui-ci, puis enregistre.</li></ol>
        <p class="note" style="margin:6px 0 0">Format du code relevé par des outils de la communauté, pas encore testé de mon côté : dis-moi si le jeu le refuse. Sinon, recrée-le à la main avec la liste ci-dessous.</p>
        <details style="margin-top:6px"><summary class="note">Voir le code</summary><textarea readonly style="width:100%;height:70px;font-size:12px">${esc(ui.exportCode)}</textarea></details></div>
      ${blocks}
      <p class="note">Ordre calculé pour le profil « ${esc(profLabel)} », dégâts « ${esc(dmgLabel)} ».</p></div>`;
    if (!d.open) d.showModal();
  }

  // Fiche d'un item (depuis n'importe où) : ce qu'il fait, ce qu'il apporte, mon avis, « Je prends ».
  function openItem(cls) {
    const it = itemBy(cls);
    if (!it) return;
    const d = $('#dlg');
    const hero = E.idx.heroById.get(S.heroId);
    const rk = E.rank(S, S.ctx);
    const x = rk.list.find((y) => y.cls === cls);
    // avis au même moment de la partie que l'atelier (items déjà choisis + un petit achat)
    const spentNow = S.items.reduce((a, c) => a + (itemBy(c)?.cost || 0), 0);
    const minuteNow = Math.max(1, Math.round((spentNow + 800) / (rk.before.ctx.soulsPerMin || 900)));
    const ins = E.playerInsights(S, S.ctx, minuteNow).rows.find((y) => y.item.cls === cls);
    const owned = S.items.includes(cls);
    d.innerHTML = `<div class="paper" style="max-width:720px;margin:auto">
      <div class="dlg-head">${itemIcon(it, 56)}<div style="flex:1"><div class="hero-name" style="font-size:22px">${esc(it.name)}</div>
        <div class="sub"><span class="tag">${x && x.price < it.cost ? `<s>${fmt(it.cost)}</s> ` : ''}${fmt(x ? x.price : it.cost)}</span> ${SLOT_FR[it.slot]} · tier ${it.tier} ${kindBadge(it)} ${ins ? `<span class="vb v-${ins.verdict.code}">${esc(ins.verdict.label)}</span>` : ''}</div></div>
        <button class="btn" data-close="1">Fermer</button></div>
      <h4>Ce qu'il fait</h4>
      ${gameTipHtml(it)}${E.PROCS[cls]?.note ? `<p class="note" style="margin:4px 0 0">Mon calcul : ${esc(E.PROCS[cls].note)}</p>` : ''}
      ${x ? `<h4>Ce qu'il t'apporte avec ton build actuel</h4><p class="note" style="margin:0">Dégâts ${pct(x.dDps, 1)} · survie ${pct(x.dEhp, 1)} sur un combat de ${rk.before.ctx.T} s</p>
        <ul>${(x.story.length ? x.story : ['Rien de chiffrable sur les dégâts ou la survie.']).map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : owned ? '<p class="note">Déjà dans ton build.</p>' : ''}
      ${(() => { if (!x || x.price < 1600) return ''; const bd = E.bundleAlternative(S, S.ctx, cls, rk); if (!bd) return ''; const t = E.bundleSentence(bd, it.name); return `<h4>Même prix, autre choix</h4><p class="${t.con ? 'down' : 'up'}" style="font-weight:600">${esc(t.con || t.pro)}</p>`; })()}
      ${E.counterInfo(it) && !(ins && ins.verdict.code === 'contre') ? `<h4>Item de contre</h4><p>${esc(E.counterInfo(it))}</p>` : ''}
      ${ins ? `<h4>Mon avis (${esc(hero.name)}, vers la minute ${minuteNow})</h4><p>${esc(ins.verdict.text)} À ce moment : ${fmt(ins.share * 100, 1)} % des achats, ${fmt(ins.wr * 100, 1)} % de victoires${ins.reliable ? '' : ' (écart trop petit pour conclure)'}.${x && x.status.code !== 'ok' ? ' Attention : ' + esc(x.status.why) + '.' : ''}</p>` : ''}
      <div class="acts">${owned ? '<span class="note">Déjà dans ton build.</span>' : `<button class="btn buy" data-pick="${esc(cls)}" data-close-after="1">Je prends ${esc(it.name)}</button>`}</div>
    </div>`;
    if (!d.open) d.showModal();
  }

  let dlgKind = null;
  const refreshDialog = () => { if (dlgKind === 'shop') openShop(); else if (dlgKind === 'hero') openHeroes(); };

  // ---------------------------------------------------------------- actions
  function setHero(id) {
    if (S.heroId !== id) { S.heroId = id; S.abilityTiers = [0, 0, 0, 0]; S.imbue = null; }
  }
  function addItem(cls) {
    const it = itemBy(cls);
    if (!it || S.items.includes(cls)) return false;
    const { replaces } = E.priceFor(it, S.items);
    const next = S.items.filter((c) => !replaces.includes(c));
    if (next.length >= S.ctx.maxSlots) { alert('Plus d\'emplacement libre : retire ou revends un item.'); return false; }
    S.items = [...next, cls];
    return true;
  }

  document.addEventListener('click', (ev) => {
    const t = ev.target.closest('button, .row, g[data-item]');
    if (!t) return;
    const d = t.dataset;
    if (d.tab) { S.tab = d.tab; ui.open = null; render(); return; }
    if (d.open === 'shop') { dlgKind = 'shop'; ui.focusShop = true; openShop(); return; }
    if (d.open === 'hero') { dlgKind = 'hero'; ui.focusHero = true; openHeroes(); return; }
    if (d.close) { $('#dlg').close(); return; }
    if (d.shopslot) { S.shopSlot = d.shopslot; ui.shopQuery = ''; openShop(); return; }
    if (d.toggle) {
      if (S.items.includes(d.toggle)) S.items = S.items.filter((c) => c !== d.toggle); else addItem(d.toggle);
      render(); openShop(); return;
    }
    if (d.hero) { setHero(+d.hero); if ($('#dlg').open) $('#dlg').close(); profilesCache = profilesCache; render(); return; }
    if (d.remove) { S.items = S.items.filter((c) => c !== d.remove); render(); return; }
    if (d.clear) { S.items = []; render(); return; }
    if (d.souls) { S.souls = d.souls === 'reset' ? 0 : Math.max(0, S.souls + +d.souls); render(); return; }
    if (d.tier) { const [k, n] = d.tier.split(':').map(Number); S.abilityTiers[k] = (S.abilityTiers[k] ?? 0) === n ? n - 1 : n; render(); return; }
    if (d.imbue !== undefined) { const k = +d.imbue; S.imbue = S.imbue === k ? null : k; render(); return; }
    if (d.ctx) { S.ctx[d.ctx] = d.val; profilesCache = null; render(); return; }
    if (d.resetCtx) { S.ctx = { ...E.DEFAULT_CTX }; profilesCache = null; render(); return; }
    if (d.style) { S.style = d.style; render(); return; }
    if (d.wsview) { ui.wsView = d.wsview; render(); return; }
    if (d.chartmode) { ui.chartMode = d.chartmode; render(); return; }
    if (d.item) { dlgKind = 'item'; openItem(d.item); return; }
    if (d.pick) { addItem(d.pick); if (d.closeAfter && $('#dlg').open) $('#dlg').close(); render(); window.scrollTo({ top: document.querySelector('.workshop')?.getBoundingClientRect().top + window.scrollY - 10, behavior: 'smooth' }); return; }
    if (d.undo) { S.items = S.items.slice(0, -1); render(); return; }
    if (d.toggleProfile) { ui.showProfile = !ui.showProfile; render(); return; }
    if (d.export) { dlgKind = 'export'; openExport(); return; }
    if (d.copycode) {
      const done = () => { t.textContent = 'Code copié ✓'; setTimeout(() => { t.textContent = 'Copier le code pour le jeu'; }, 1500); };
      try { navigator.clipboard.writeText(ui.exportCode).then(done, () => { prompt('Copie ce code :', ui.exportCode); }); } catch (e) { prompt('Copie ce code :', ui.exportCode); }
      return;
    }
    if (d.copy) {
      const done = () => { t.textContent = 'Copié ✓'; setTimeout(() => { t.textContent = 'Copier la liste'; }, 1500); };
      try { navigator.clipboard.writeText(ui.exportText).then(done, () => { prompt('Copie ce texte :', ui.exportText); }); } catch (e) { prompt('Copie ce texte :', ui.exportText); }
      return;
    }
    if (d.compare) { ui.compare = !ui.compare; render(); return; }
    if (d.goab !== undefined) { S.tab = 'spells'; render(); const el = document.getElementById('spell-' + d.goab); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    if (d.vfilter) { S.vfilter = d.vfilter; render(); return; }
    if (d.wrmin) { S.wrMinute = d.wrmin === 'all' ? null : +d.wrmin; render(); return; }
    if (d.minute) { S.minute = +d.minute; render(); return; }
    if (d.heronw) { S.heroNW = +d.heronw; render(); return; }
    if (d.buy) {
      const it = itemBy(d.buy);
      const { price } = E.priceFor(it, S.items);
      if (addItem(d.buy)) { S.souls = Math.max(0, S.souls - price); ui.open = null; }
      render(); return;
    }
    if (d.own) { if (addItem(d.own)) ui.open = null; render(); return; }
    if (d.insrow !== undefined && t.classList.contains('row')) {
      if (ev.target.closest('.why')) return;
      ui.openItem = ui.openItem === d.insrow ? null : d.insrow; render(); return;
    }
    if (d.row !== undefined && t.classList.contains('row')) {
      if (ev.target.closest('.why')) return;
      ui.open = ui.open === d.row ? null : d.row; render(); return;
    }
  });
  document.addEventListener('change', (ev) => {
    const t = ev.target;
    if (t.id === 'souls') { S.souls = Math.max(0, Math.round(+t.value || 0)); render(); }
    if (t.dataset.field) { const v = +t.value / +t.dataset.mult; if (Number.isFinite(v)) { S.ctx[t.dataset.field] = t.dataset.field === 'maxSlots' ? Math.max(1, Math.round(v)) : Math.max(0, v); profilesCache = null; render(); } }
    if (t.dataset.tgt) {
      const o = S.ctx.targetOverride || {};
      const tgt = E.targetFor(S.ctx, S.souls);
      const v = t.value === '' ? null : +t.value;
      o[t.dataset.tgt] = v === null ? null : (t.dataset.tgt === 'hp' ? v : v / 100);
      const full = { hp: o.hp ?? tgt.hp, bulletRes: o.bulletRes ?? tgt.bulletRes, spiritRes: o.spiritRes ?? tgt.spiritRes };
      S.ctx.targetOverride = (o.hp == null && o.bulletRes == null && o.spiritRes == null) ? null : full;
      render();
    }
  });
  document.addEventListener('input', (ev) => {
    const t = ev.target;
    if (t.id === 'weight') { S.ctx.weight = +t.value; clearTimeout(ui.wt); ui.wt = setTimeout(render, 120); }
    if (t.id === 'shopq') { ui.shopQuery = t.value; ui.focusShop = true; openShop(); }
    if (t.id === 'heroq') { ui.heroQuery = t.value; ui.focusHero = true; openHeroes(); }
  });
  $('#dlg').addEventListener('close', () => { dlgKind = null; });

  // ---------------------------------------------------------------- patch : bandeaux
  function patchInfo() {
    const m = G.meta;
    const d = m.patch ? new Date(m.patch.date).toLocaleDateString('fr-FR') : '';
    $('#patch').innerHTML = `Données : <b>${esc(m.patch ? m.patch.title : 'version ' + m.client_version)}</b>${d ? ` (${d})` : ''} · version ${m.client_version}${m.patch ? ` · <a href="${esc(m.patch.link)}" target="_blank" rel="noopener">notes officielles</a>` : ''}`;
    const seen = store.get('dt-seen-version', null);
    const banners = [];
    if (seen && seen !== m.client_version) banners.push(`<div class="banner ok">Nouveau patch intégré : ${esc(m.patch ? m.patch.title : '')}. Les données sont à jour.</div>`);
    store.set('dt-seen-version', m.client_version);
    $('#banners').innerHTML = banners.join('');
    fetch('https://api.deadlock-api.com/v1/assets/steam-info').then((r) => (r.ok ? r.json() : null)).then((info) => {
      if (info && info.client_version > m.client_version) {
        $('#banners').insertAdjacentHTML('beforeend', `<div class="banner">Nouveau patch détecté (version ${info.client_version}). Mise à jour automatique des données en cours, d'ici une heure environ.</div>`);
      }
    }).catch(() => {});
  }

  patchInfo();
  render();
})();
