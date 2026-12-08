let allMatches = [];
let selectedLeague = "ALL";
let selectedDateFilter = "ALL";
let searchQuery = "";

async function loadPredictions() {
  try {
    const res = await fetch("data/predictions.json?t=" + Date.now());
    if (!res.ok) throw new Error("JSON non trovato");
    const data = await res.json();
    allMatches = data.matches || [];
    document.getElementById("last-updated").textContent =
      `Aggiornato: ${data.updated_at} (${allMatches.length} match)`;
    renderMatches();
  } catch (err) {
    document.getElementById("last-updated").textContent = "In attesa sincronizzazione...";
    document.getElementById("matches-grid").innerHTML = `
      <div style="grid-column: 1/-1; text-align: center; padding: 40px; background: var(--bg-card); border-radius: 14px; border: 1px solid var(--border);">
        <h3 style="margin-bottom: 8px;">Generazione palinsesto in corso</h3>
        <p style="color: var(--text-secondary); font-size: 0.9rem;">
          Attendi che l'Action su GitHub completi l'esecuzione, poi ricarica la pagina.
        </p>
      </div>`;
  }
}

function getFilteredMatches() {
  const now = new Date();
  const todayStr = now.toISOString().split("T")[0];
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowStr = tomorrow.toISOString().split("T")[0];

  return allMatches.filter(m => {
    const leagueOk = selectedLeague === "ALL" || m.league === selectedLeague;
    let dateOk = true;
    if (selectedDateFilter === "TODAY") dateOk = m.date === todayStr;
    if (selectedDateFilter === "TOMORROW") dateOk = m.date === tomorrowStr;
    const searchOk = !searchQuery ||
      m.home.toLowerCase().includes(searchQuery) ||
      m.away.toLowerCase().includes(searchQuery);
    return leagueOk && dateOk && searchOk;
  });
}

function renderMatches() {
  const grid = document.getElementById("matches-grid");
  const matches = getFilteredMatches();

  if (matches.length === 0) {
    grid.innerHTML = `<p style="color: var(--text-secondary); grid-column: 1/-1; text-align: center; padding: 30px;">Nessuna partita trovata per i filtri selezionati.</p>`;
    return;
  }

  grid.innerHTML = matches.map(m => {
    const o1 = m.outcomes.find(o => o.market === "1");
    const ox = m.outcomes.find(o => o.market === "X");
    const o2 = m.outcomes.find(o => o.market === "2");
    const isUcl = m.league.includes("Champions") || m.league.includes("Europa");

    const scorersHtml = (m.scorers && m.scorers.length > 0)
      ? `<div class="scorers-box">
          <div class="scorers-title">Probabili Marcatori</div>
          <div class="scorer-list">
            ${m.scorers.map(s => `
              <div class="scorer-row">
                <span>${s.player} <small style="color:var(--text-secondary)">(${s.team})</small></span>
                <strong>${s.prob}% (@${s.odd.toFixed(2)})</strong>
              </div>
            `).join("")}
          </div>
        </div>`
      : "";

    return `
      <article class="match-card">
        <div class="match-meta">
          <span class="league-tag ${isUcl ? 'ucl' : ''}">${m.league}</span>
          <span>${m.date} • ${m.time}</span>
        </div>

        <div class="teams-header">
          <div>
            <div class="team-line">
              ${m.home_logo ? `<img src="${m.home_logo}" class="team-logo" alt="">` : ""}
              <span>${m.home}</span>
            </div>
            <div class="team-line">
              ${m.away_logo ? `<img src="${m.away_logo}" class="team-logo" alt="">` : ""}
              <span>${m.away}</span>
            </div>
          </div>
          <div class="xg-box">
            <span>Gol Attesi (xG)</span>
            <strong>${m.xg_home} - ${m.xg_away}</strong>
          </div>
        </div>

        <div>
          <div class="prob-labels">
            <span>1 (${o1.prob}%)</span>
            <span>X (${ox.prob}%)</span>
            <span>2 (${o2.prob}%)</span>
          </div>
          <div class="prob-bar">
            <div class="bar-1" style="width: ${o1.prob}%"></div>
            <div class="bar-x" style="width: ${ox.prob}%"></div>
            <div class="bar-2" style="width: ${o2.prob}%"></div>
          </div>
        </div>

        <div class="odds-row">
          <div class="odd-pill"><span>1</span><strong>${o1.odd.toFixed(2)}</strong></div>
          <div class="odd-pill"><span>X</span><strong>${ox.odd.toFixed(2)}</strong></div>
          <div class="odd-pill"><span>2</span><strong>${o2.odd.toFixed(2)}</strong></div>
        </div>

        <div class="stats-strip">
          <div class="stat-mini">
            <span>Corner Attesi</span>
            <strong>${m.stats.corners_total}</strong>
            <small>${m.stats.corners_home} - ${m.stats.corners_away}</small>
          </div>
          <div class="stat-mini">
            <span>Cartellini Attesi</span>
            <strong>${m.stats.cards_total}</strong>
            <small>${m.stats.cards_home} - ${m.stats.cards_away}</small>
          </div>
          <div class="stat-mini">
            <span>Falli Attesi</span>
            <strong>${m.stats.fouls_total}</strong>
            <small>${m.stats.fouls_home} - ${m.stats.fouls_away}</small>
          </div>
        </div>

        ${scorersHtml}

        <div class="ai-pick">
          <span>Top Pick AI: <strong>${m.best_pick.label}</strong></span>
          <span><strong>${m.best_pick.prob}%</strong> (@${m.best_pick.odd.toFixed(2)})</span>
        </div>
      </article>
    `;
  }).join("");
}

/**
 * TOP 3 COMBINAZIONI A TOLLERANZA ZERO (QUOTA ESATTA AL CENTESIMO)
 * 1. Filtra prima di tutto le combinazioni la cui quota arrotondata al centesimo
 *    coincide esattamente con targetOdds (diff <= 0.005) e le ordina per probabilità AI decrescente.
 * 2. Se nel palinsesto esistono meno di 3 combinazioni esatte al centesimo,
 *    completa la Top 3 con le quote matematicamente più vicine.
 */
function generateTop3Accumulators(targetOdds, k, marketFilter) {
  const pool = getFilteredMatches().map(m => {
    let valid = m.outcomes;
    if (marketFilter === "1x2") valid = m.outcomes.filter(o => o.cat === "1x2");
    else if (marketFilter === "dc") valid = m.outcomes.filter(o => o.cat === "dc");
    else if (marketFilter === "goals") valid = m.outcomes.filter(o => o.cat === "goals");
    else if (marketFilter === "stats") valid = m.outcomes.filter(o => o.cat === "corners" || o.cat === "cards");

    valid = [...valid].sort((a, b) => b.prob - a.prob);
    return { match: m, outcomes: valid };
  }).filter(item => item.outcomes.length > 0);

  if (pool.length < k) return [];

  const targetCents = Math.round(targetOdds * 100);

  // Caso Singola (k === 1): scansione completa di tutte le partite filtrate
  if (k === 1) {
    const candidates = [];
    for (const item of pool) {
      for (const out of item.outcomes) {
        const oddCents = Math.round(out.odd * 100);
        const diffCents = Math.abs(oddCents - targetCents);
        candidates.push({
          picks: [{ match: item.match, outcome: out }],
          totalOdd: out.odd,
          totalProb: out.prob / 100,
          diffCents,
          isExact: diffCents === 0
        });
      }
    }

    candidates.sort((a, b) => {
      if (a.isExact && !b.isExact) return -1;
      if (!a.isExact && b.isExact) return 1;
      if (a.isExact && b.isExact) return b.totalProb - a.totalProb;
      if (a.diffCents !== b.diffCents) return a.diffCents - b.diffCents;
      return b.totalProb - a.totalProb;
    });

    return candidates.slice(0, 3);
  }

  // Caso Multipla (k >= 2): ricerca combinatoria mirata intorno alla quota esatta
  pool.sort((a, b) => b.outcomes[0].prob - a.outcomes[0].prob);
  const topPool = pool.slice(0, 24);

  const exactMatches = [];
  const nearMatches = [];
  const maxSearchOdd = targetOdds * 1.06;
  const minSearchOdd = targetOdds * 0.94;
  let explored = 0;
  const MAX_EXPLORE = 180000;

  function backtrack(idx, combo, odd, prob) {
    if (explored > MAX_EXPLORE) return;
    if (combo.length === k) {
      explored++;
      const oddCents = Math.round(odd * 100);
      const diffCents = Math.abs(oddCents - targetCents);
      if (diffCents === 0) {
        exactMatches.push({
          picks: [...combo],
          totalOdd: odd,
          totalProb: prob,
          diffCents: 0,
          isExact: true
        });
      } else if (odd >= minSearchOdd && odd <= maxSearchOdd) {
        nearMatches.push({
          picks: [...combo],
          totalOdd: odd,
          totalProb: prob,
          diffCents,
          isExact: false
        });
      }
      return;
    }

    if (odd > maxSearchOdd) return;

    for (let i = idx; i <= topPool.length - (k - combo.length); i++) {
      for (const out of topPool[i].outcomes) {
        const nextOdd = odd * out.odd;
        if (nextOdd > maxSearchOdd) continue;
        combo.push({ match: topPool[i].match, outcome: out });
        backtrack(i + 1, combo, nextOdd, prob * (out.prob / 100));
        combo.pop();
      }
    }
  }

  backtrack(0, [], 1.0, 1.0);

  // Ordina gli esatti per probabilità decrescente (evitando duplicati identici)
  exactMatches.sort((a, b) => b.totalProb - a.totalProb);
  const results = [];
  const usedSignatures = new Set();

  for (const cand of exactMatches) {
    const sig = cand.picks.map(p => `${p.match.id}:${p.outcome.market}`).join("|");
    if (!usedSignatures.has(sig)) {
      usedSignatures.add(sig);
      results.push(cand);
      if (results.length === 3) return results;
    }
  }

  // Se meno di 3 esatti al centesimo, completa con i più vicini in assoluto
  nearMatches.sort((a, b) => {
    if (a.diffCents !== b.diffCents) return a.diffCents - b.diffCents;
    return b.totalProb - a.totalProb;
  });

  for (const cand of nearMatches) {
    const sig = cand.picks.map(p => `${p.match.id}:${p.outcome.market}`).join("|");
    if (!usedSignatures.has(sig)) {
      usedSignatures.add(sig);
      results.push(cand);
      if (results.length === 3) break;
    }
  }

  return results;
}

document.getElementById("acca-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const targetOdds = parseFloat(document.getElementById("target-odds").value);
  const k = parseInt(document.getElementById("num-matches").value, 10);
  const marketFilter = document.getElementById("market-filter").value;
  const box = document.getElementById("acca-result");

  const top3 = generateTop3Accumulators(targetOdds, k, marketFilter);
  box.classList.remove("hidden");

  if (!top3 || top3.length === 0) {
    box.innerHTML = `<p style="color: var(--amber);">Nessuna combinazione disponibile per quota <strong>${targetOdds.toFixed(2)}</strong> con <strong>${k}</strong> ${k === 1 ? 'partita' : 'partite'} nei filtri attuali.</p>`;
    return;
  }

  const rankLabels = ["#1 Migliore Scelta", "#2 Alternativa", "#3 Alternativa"];

  box.innerHTML = `
    <div class="top3-grid">
      ${top3.map((combo, index) => {
        const badgeHtml = combo.isExact
          ? `<span class="match-status-badge exact">QUOTA ESATTA (${combo.totalOdd.toFixed(2)})</span>`
          : `<span class="match-status-badge near">PIÙ VICINA (@${combo.totalOdd.toFixed(2)})</span>`;

        return `
          <div class="alt-card ${index === 0 ? 'rank-1' : ''}">
            <div class="alt-header">
              <span class="rank-badge">${rankLabels[index]}</span>
              ${badgeHtml}
            </div>

            <div class="alt-metrics">
              <div class="metric">
                <span>Quota Finale</span>
                <strong class="odd-val">${combo.totalOdd.toFixed(2)}</strong>
              </div>
              <div class="metric">
                <span>Probabilità AI</span>
                <strong>${(combo.totalProb * 100).toFixed(1)}%</strong>
              </div>
            </div>

            <div class="acca-list">
              ${combo.picks.map(p => `
                <div class="acca-item">
                  <div class="acca-item-info">
                    <strong>${p.match.home} vs ${p.match.away}</strong>
                    <span>${p.match.league} • ${p.match.date} (${p.match.time})</span>
                  </div>
                  <div class="acca-item-badge">
                    <span class="pick-pill">${p.outcome.label} (${p.outcome.prob}%)</span>
                    <span class="odd-box">@${p.outcome.odd.toFixed(2)}</span>
                  </div>
                </div>
              `).join("")}
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
});

document.getElementById("league-tabs").addEventListener("click", (e) => {
  if (!e.target.classList.contains("tab")) return;
  document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
  e.target.classList.add("active");
  selectedLeague = e.target.dataset.league;
  renderMatches();
});

document.getElementById("date-select").addEventListener("change", (e) => {
  selectedDateFilter = e.target.value;
  renderMatches();
});

document.getElementById("team-search").addEventListener("input", (e) => {
  searchQuery = e.target.value.trim().toLowerCase();
  renderMatches();
});

loadPredictions();
