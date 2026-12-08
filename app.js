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
          Attendi che l'Action su GitHub completi l'esecuzione (circa 30 secondi), poi ricarica la pagina.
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

function generateOptimalAccumulator(targetOdds, k, marketFilter) {
  const pool = getFilteredMatches().map(m => {
    let valid = m.outcomes;
    if (marketFilter === "1x2") valid = m.outcomes.filter(o => o.cat === "1x2");
    else if (marketFilter === "dc") valid = m.outcomes.filter(o => o.cat === "dc");
    else if (marketFilter === "goals") valid = m.outcomes.filter(o => o.cat === "goals");
    else if (marketFilter === "stats") valid = m.outcomes.filter(o => o.cat === "corners" || o.cat === "cards");

    valid = [...valid].sort((a, b) => b.prob - a.prob);
    return { match: m, outcomes: valid };
  }).filter(item => item.outcomes.length > 0);

  if (pool.length < k) return null;

  // Gestione dedicata e istantanea per la Singola (k === 1)
  if (k === 1) {
    let bestSingle = null;
    let bestSingleScore = -Infinity;
    const minT = targetOdds * 0.78;
    const maxT = targetOdds * 1.25;

    for (const item of pool) {
      for (const out of item.outcomes) {
        if (out.odd >= minT && out.odd <= maxT) {
          const penalty = Math.abs(out.odd - targetOdds) / targetOdds;
          const score = (out.prob / 100) * (1 - penalty * 0.45);
          if (score > bestSingleScore) {
            bestSingleScore = score;
            bestSingle = {
              picks: [{ match: item.match, outcome: out }],
              totalOdd: out.odd,
              totalProb: out.prob / 100
            };
          }
        }
      }
    }
    return bestSingle;
  }

  pool.sort((a, b) => b.outcomes[0].prob - a.outcomes[0].prob);
  const topPool = pool.slice(0, 26);

  let bestCombo = null;
  let bestScore = -Infinity;
  const minTarget = targetOdds * 0.80;
  const maxTarget = targetOdds * 1.20;

  function backtrack(idx, combo, odd, prob) {
    if (combo.length === k) {
      if (odd >= minTarget && odd <= maxTarget) {
        const penalty = Math.abs(odd - targetOdds) / targetOdds;
        const score = prob * (1 - penalty * 0.35);
        if (score > bestScore) {
          bestScore = score;
          bestCombo = { picks: [...combo], totalOdd: odd, totalProb: prob };
        }
      }
      return;
    }
    if (odd > maxTarget) return;

    for (let i = idx; i <= topPool.length - (k - combo.length); i++) {
      for (const out of topPool[i].outcomes) {
        const nextOdd = odd * out.odd;
        if (nextOdd > maxTarget) continue;
        combo.push({ match: topPool[i].match, outcome: out });
        backtrack(i + 1, combo, nextOdd, prob * (out.prob / 100));
        combo.pop();
      }
    }
  }

  backtrack(0, [], 1.0, 1.0);
  return bestCombo;
}

document.getElementById("acca-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const targetOdds = parseFloat(document.getElementById("target-odds").value);
  const k = parseInt(document.getElementById("num-matches").value, 10);
  const marketFilter = document.getElementById("market-filter").value;
  const box = document.getElementById("acca-result");

  const combo = generateOptimalAccumulator(targetOdds, k, marketFilter);
  box.classList.remove("hidden");

  if (!combo) {
    box.innerHTML = `<p style="color: var(--amber);">Nessuna combinazione trovata vicino a quota <strong>${targetOdds.toFixed(2)}</strong> con <strong>${k}</strong> ${k === 1 ? 'partita' : 'partite'}. Prova a variare leggermente la quota o i mercati.</p>`;
    return;
  }

  const labelTitle = k === 1 ? "Singola Ottimale AI (1 Evento)" : `Multipla Ottimale AI (${k} Eventi)`;

  box.innerHTML = `
    <div class="acca-summary">
      <div>
        <strong>${labelTitle}</strong>
        <p style="font-size: 0.82rem; color: var(--text-secondary);">Selezionata con la massima probabilità matematica per il target scelto</p>
      </div>
      <div class="acca-metrics">
        <div class="metric"><span>Quota Totale</span><strong>${combo.totalOdd.toFixed(2)}</strong></div>
        <div class="metric"><span>Probabilità AI</span><strong>${(combo.totalProb * 100).toFixed(1)}%</strong></div>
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
