let allMatches = [];
let selectedLeague = "ALL";
let selectedDateFilter = "ALL";

// Carica i pronostici generati da GitHub Actions
async function loadPredictions() {
  try {
    const res = await fetch("data/predictions.json?t=" + Date.now());
    const data = await res.json();
    allMatches = data.matches || [];
    document.getElementById("last-updated").textContent = `Aggiornato: ${data.updated_at}`;
    renderMatches();
  } catch (err) {
    document.getElementById("last-updated").textContent = "In attesa del primo run AI";
    document.getElementById("matches-grid").innerHTML = `
      <p style="color: var(--text-secondary); grid-column: 1/-1; text-align: center; padding: 40px;">
        Nessun dato trovato in <code>data/predictions.json</code>. Avvia la GitHub Action per generare i pronostici!
      </p>`;
  }
}

function getFilteredMatches() {
  const todayStr = new Date().toISOString().split("T")[0];
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowStr = tomorrow.toISOString().split("T")[0];

  return allMatches.filter(m => {
    const leagueOk = selectedLeague === "ALL" || m.league === selectedLeague;
    let dateOk = true;
    if (selectedDateFilter === "TODAY") dateOk = m.date === todayStr;
    if (selectedDateFilter === "TOMORROW") dateOk = m.date === tomorrowStr;
    return leagueOk && dateOk;
  });
}

function renderMatches() {
  const grid = document.getElementById("matches-grid");
  const matches = getFilteredMatches();

  if (matches.length === 0) {
    grid.innerHTML = `<p style="color: var(--text-secondary); grid-column: 1/-1;">Nessuna partita in programma per i filtri selezionati.</p>`;
    return;
  }

  grid.innerHTML = matches.map(m => {
    const o1 = m.outcomes.find(o => o.market === "1");
    const ox = m.outcomes.find(o => o.market === "X");
    const o2 = m.outcomes.find(o => o.market === "2");

    return `
      <article class="match-card">
        <div class="match-meta">
          <span class="league-tag">${m.league}</span>
          <span>${m.date} • ${m.time}</span>
        </div>

        <div class="teams-row">
          <div>
            <div>${m.home}</div>
            <div>${m.away}</div>
          </div>
          <div class="xg-badge">
            xG: ${m.xg_home} - ${m.xg_away}
          </div>
        </div>

        <div class="prob-bar-wrapper">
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

        <div class="odds-grid">
          <div class="odd-cell"><span>1</span><strong>${o1.odd.toFixed(2)}</strong></div>
          <div class="odd-cell"><span>X</span><strong>${ox.odd.toFixed(2)}</strong></div>
          <div class="odd-cell"><span>2</span><strong>${o2.odd.toFixed(2)}</strong></div>
        </div>

        <div class="ai-recommendation">
          <span>Consiglio AI: <strong>${m.best_pick.label}</strong></span>
          <span>Prob. <strong>${m.best_pick.prob}%</strong> (@${m.best_pick.odd.toFixed(2)})</span>
        </div>
      </article>
    `;
  }).join("");
}

/**
 * ALGORITMO DI OTTIMIZZAZIONE COMBINATORIA (Branch & Bound)
 * Trova K partite diverse il cui prodotto delle quote è vicino a targetOdds,
 * massimizzando il prodotto delle probabilità stimate dal modello.
 */
function generateOptimalAccumulator(targetOdds, k, marketFilter) {
  const pool = getFilteredMatches().map(m => {
    let validOutcomes = m.outcomes;
    if (marketFilter === "1x2") {
      validOutcomes = m.outcomes.filter(o => ["1", "X", "2"].includes(o.market));
    } else if (marketFilter === "goals") {
      validOutcomes = m.outcomes.filter(o => ["Over 2.5", "Gol"].includes(o.market));
    }
    // Ordina gli esiti della partita per probabilità decrescente
    validOutcomes = [...validOutcomes].sort((a, b) => b.prob - a.prob);
    return { match: m, outcomes: validOutcomes };
  }).filter(item => item.outcomes.length > 0);

  if (pool.length < k) {
    return null;
  }

  // Ordina il pool per probabilità massima disponibile per velocizzare la ricerca
  pool.sort((a, b) => b.outcomes[0].prob - a.outcomes[0].prob);
  const topPool = pool.slice(0, 22); // Limita alle top 22 partite per prestazioni istantanee

  let bestCombo = null;
  let bestScore = -Infinity;

  // Tolleranza del 18% intorno alla quota target
  const minTarget = targetOdds * 0.82;
  const maxTarget = targetOdds * 1.18;

  function backtrack(startIdx, currentCombo, currentOdd, currentProb) {
    if (currentCombo.length === k) {
      if (currentOdd >= minTarget && currentOdd <= maxTarget) {
        // Penalizza leggermente lo scostamento dalla quota esatta, premia la probabilità
        const distancePenalty = Math.abs(currentOdd - targetOdds) / targetOdds;
        const score = currentProb * (1 - distancePenalty * 0.35);
        if (score > bestScore) {
          bestScore = score;
          bestCombo = {
            picks: [...currentCombo],
            totalOdd: currentOdd,
            totalProb: currentProb
          };
        }
      }
      return;
    }

    // Potatura (Pruning): se la quota attuale supera già il massimo consentito
    if (currentOdd > maxTarget) return;

    for (let i = startIdx; i <= topPool.length - (k - currentCombo.length); i++) {
      const item = topPool[i];
      for (const outcome of item.outcomes) {
        const nextOdd = currentOdd * outcome.odd;
        if (nextOdd > maxTarget) continue;

        currentCombo.push({ match: item.match, outcome });
        backtrack(i + 1, currentCombo, nextOdd, currentProb * (outcome.prob / 100));
        currentCombo.pop();
      }
    }
  }

  backtrack(0, [], 1.0, 1.0);
  return bestCombo;
}

// Event Listeners
document.getElementById("acca-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const targetOdds = parseFloat(document.getElementById("target-odds").value);
  const k = parseInt(document.getElementById("num-matches").value, 10);
  const marketFilter = document.getElementById("market-filter").value;
  const resultBox = document.getElementById("acca-result");

  const combo = generateOptimalAccumulator(targetOdds, k, marketFilter);
  resultBox.classList.remove("hidden");

  if (!combo) {
    resultBox.innerHTML = `
      <p style="color: var(--amber);">
        Nessuna combinazione trovata vicina a quota <strong>${targetOdds.toFixed(2)}</strong> con <strong>${k}</strong> partite. Prova ad aumentare/diminuire la quota target o a cambiare il numero di eventi.
      </p>`;
    return;
  }

  const combinedProbPct = (combo.totalProb * 100).toFixed(1);

  resultBox.innerHTML = `
    <div class="acca-summary">
      <div>
        <strong>Multipla Ottimale Generata (${k} Eventi)</strong>
        <p style="font-size: 0.85rem; color: var(--text-secondary);">Selezionata tra migliaia di combinazioni possibili</p>
      </div>
      <div class="acca-metrics">
        <div class="metric">
          <span>Quota Totale</span>
          <strong>${combo.totalOdd.toFixed(2)}</strong>
        </div>
        <div class="metric">
          <span>Probabilità AI</span>
          <strong>${combinedProbPct}%</strong>
        </div>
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

loadPredictions();
