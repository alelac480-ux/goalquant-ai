import json
import math
import os
import re
from datetime import datetime, timedelta, timezone
import pandas as pd
import requests

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
}

LEAGUES = [
    {"name": "Champions League", "espn": "uefa.champions", "fd": None},
    {"name": "Europa League", "espn": "uefa.europa", "fd": None},
    {"name": "Serie A", "espn": "ita.1", "fd": "I1"},
    {"name": "Premier League", "espn": "eng.1", "fd": "E0"},
    {"name": "La Liga", "espn": "esp.1", "fd": "SP1"},
    {"name": "Bundesliga", "espn": "ger.1", "fd": "D1"},
    {"name": "Ligue 1", "espn": "fra.1", "fd": "F1"},
]

SEASONS_FD = ["2627", "2526"]

def poisson_prob(lmbda, k):
    if lmbda <= 0:
        return 1.0 if k == 0 else 0.0
    return (lmbda ** k) * math.exp(-lmbda) / math.factorial(k)

def prob_over(lmbda, line):
    """Calcola P(X > line) usando Poisson (es. line=2.5 -> P(X >= 3))."""
    threshold = int(math.floor(line))
    cum_prob = sum(poisson_prob(lmbda, k) for k in range(threshold + 1))
    return max(0.02, min(0.98, 1.0 - cum_prob))

def fair_odd(prob):
    prob = max(0.05, min(0.94, prob))
    return round((1.0 / prob) * 0.95, 2)

def clean_name(name):
    name = re.sub(r"\b(FC|CF|AC|AS|SS|SSC|ACF|BC|SC|AFC|CFC|US|UC|RC|RCD|CA|CD|UD|SD|VfB|VfL|SV|TSG|FSV|RB|1\.|04|05|1909|1899)\b", "", name)
    return re.sub(r"\s+", " ", name).strip()

def load_historical_data(fd_code):
    """Scarica i CSV con gol, corner, falli e cartellini."""
    if not fd_code:
        return None
    for season in SEASONS_FD:
        url = f"https://www.football-data.co.uk/mmz4281/{season}/{fd_code}.csv"
        try:
            df = pd.read_csv(url)
            required = ["HomeTeam", "AwayTeam", "FTHG", "FTAG"]
            if all(c in df.columns for c in required):
                df = df.dropna(subset=required)
                if len(df) >= 10:
                    return df
        except Exception:
            continue
    return None

def find_team_rows(df, team_name, is_home=True):
    col = "HomeTeam" if is_home else "AwayTeam"
    cleaned = clean_name(team_name).lower()
    exact = df[df[col].str.lower() == cleaned]
    if len(exact) >= 2:
        return exact
    # Ricerca parziale (es. "Inter" in "Internazionale")
    words = [w for w in cleaned.split() if len(w) >= 4]
    for w in words:
        partial = df[df[col].str.lower().str.contains(re.escape(w), na=False)]
        if len(partial) >= 2:
            return partial
    return pd.DataFrame()

def get_team_scorers(league_slug, team_id, team_name, expected_team_goals):
    """Recupera i migliori marcatori reali della squadra da ESPN."""
    scorers = []
    try:
        url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{league_slug}/teams/{team_id}/leaders"
        res = requests.get(url, headers=HEADERS, timeout=8)
        if res.status_code == 200:
            data = res.json()
            for cat in data.get("leaders", []):
                if "goal" in cat.get("name", "").lower() or "score" in cat.get("name", "").lower():
                    for leader in cat.get("leaders", [])[:3]:
                        athlete = leader.get("athlete", {})
                        p_name = athlete.get("displayName") or athlete.get("shortName")
                        goals_val = float(leader.get("value", 1))
                        if p_name:
                            # Quota gol giocatore stimata sulla quota gol della squadra
                            share = min(0.42, max(0.12, goals_val / 28.0))
                            p_lambda = expected_team_goals * share
                            prob_score = round((1 - math.exp(-p_lambda)) * 100, 1)
                            scorers.append({
                                "player": p_name,
                                "team": team_name,
                                "season_goals": int(goals_val),
                                "prob": max(12.0, min(68.0, prob_score)),
                                "odd": fair_odd(max(0.12, min(0.68, prob_score / 100.0)))
                            })
                    break
    except Exception:
        pass
    return scorers

def compute_predictions(df, home_name, away_name, home_form_avg=1.45, away_form_avg=1.15):
    # Medie base europee (usate anche per Champions/Europa League)
    avg_hg, avg_ag = 1.52, 1.22
    avg_hc, avg_ac = 5.3, 4.4
    avg_hf, avg_af = 11.8, 12.2
    avg_hy, avg_ay = 2.0, 2.2

    xg_h, xg_a = home_form_avg, away_form_avg
    exp_hc, exp_ac = avg_hc, avg_ac
    exp_hf, exp_af = avg_hf, avg_af
    exp_hy, exp_ay = avg_hy, avg_ay

    if df is not None and len(df) >= 10:
        avg_hg = df["FTHG"].mean()
        avg_ag = df["FTAG"].mean()
        h_rows = find_team_rows(df, home_name, True)
        a_rows = find_team_rows(df, away_name, False)

        if len(h_rows) >= 2 and len(a_rows) >= 2:
            xg_h = (h_rows["FTHG"].mean() / avg_hg) * (a_rows["FTHG"].mean() / avg_hg) * avg_hg
            xg_a = (a_rows["FTAG"].mean() / avg_ag) * (h_rows["FTAG"].mean() / avg_ag) * avg_ag

            if "HC" in df.columns and "AC" in df.columns:
                exp_hc = (h_rows["HC"].mean() + a_rows["HC"].mean()) / 2
                exp_ac = (a_rows["AC"].mean() + h_rows["AC"].mean()) / 2

            if "HF" in df.columns and "AF" in df.columns:
                exp_hf = (h_rows["HF"].mean() + a_rows["HF"].mean()) / 2
                exp_af = (a_rows["AF"].mean() + h_rows["AF"].mean()) / 2

            if "HY" in df.columns and "AY" in df.columns:
                h_cards = h_rows["HY"].mean() + (h_rows["HR"].mean() * 2 if "HR" in df.columns else 0)
                a_cards = a_rows["AY"].mean() + (a_rows["AR"].mean() * 2 if "AR" in df.columns else 0)
                exp_hy = max(1.1, h_cards)
                exp_ay = max(1.2, a_cards)

    xg_h = max(0.35, min(3.8, xg_h))
    xg_a = max(0.25, min(3.4, xg_a))

    # Matrice Poisson Gol
    p1 = px = p2 = p_ov15 = p_ov25 = p_ov35 = p_btts = 0.0
    for i in range(9):
        for j in range(9):
            p = poisson_prob(xg_h, i) * poisson_prob(xg_a, j)
            if i > j:
                p1 += p
            elif i == j:
                px += p
            else:
                p2 += p
            if (i + j) >= 2:
                p_ov15 += p
            if (i + j) >= 3:
                p_ov25 += p
            if (i + j) >= 4:
                p_ov35 += p
            if i >= 1 and j >= 1:
                p_btts += p

    tot = p1 + px + p2
    p1, px, p2 = p1 / tot, px / tot, p2 / tot

    # Corner, Cartellini e Falli totali attesi
    tot_corners = round(exp_hc + exp_ac, 1)
    tot_cards = round(exp_hy + exp_ay, 1)
    tot_fouls = round(exp_hf + exp_af, 1)

    p_ov85_c = prob_over(tot_corners, 8.5)
    p_ov95_c = prob_over(tot_corners, 9.5)
    p_ov35_y = prob_over(tot_cards, 3.5)
    p_ov45_y = prob_over(tot_cards, 4.5)

    outcomes = [
        {"market": "1", "cat": "1x2", "label": f"1 ({home_name})", "prob": round(p1 * 100, 1), "odd": fair_odd(p1)},
        {"market": "X", "cat": "1x2", "label": "X (Pareggio)", "prob": round(px * 100, 1), "odd": fair_odd(px)},
        {"market": "2", "cat": "1x2", "label": f"2 ({away_name})", "prob": round(p2 * 100, 1), "odd": fair_odd(p2)},
        {"market": "1X", "cat": "dc", "label": "Doppia Chance 1X", "prob": round((p1 + px) * 100, 1), "odd": fair_odd(p1 + px)},
        {"market": "X2", "cat": "dc", "label": "Doppia Chance X2", "prob": round((px + p2) * 100, 1), "odd": fair_odd(px + p2)},
        {"market": "12", "cat": "dc", "label": "Doppia Chance 12", "prob": round((p1 + p2) * 100, 1), "odd": fair_odd(p1 + p2)},
        {"market": "Over 1.5", "cat": "goals", "label": "Over 1.5 Gol", "prob": round(p_ov15 * 100, 1), "odd": fair_odd(p_ov15)},
        {"market": "Over 2.5", "cat": "goals", "label": "Over 2.5 Gol", "prob": round(p_ov25 * 100, 1), "odd": fair_odd(p_ov25)},
        {"market": "Under 2.5", "cat": "goals", "label": "Under 2.5 Gol", "prob": round((1 - p_ov25) * 100, 1), "odd": fair_odd(1 - p_ov25)},
        {"market": "Gol", "cat": "goals", "label": "Gol (Entrambe Segnano)", "prob": round(p_btts * 100, 1), "odd": fair_odd(p_btts)},
        {"market": "Over 8.5 Corner", "cat": "corners", "label": "Over 8.5 Corner", "prob": round(p_ov85_c * 100, 1), "odd": fair_odd(p_ov85_c)},
        {"market": "Over 9.5 Corner", "cat": "corners", "label": "Over 9.5 Corner", "prob": round(p_ov95_c * 100, 1), "odd": fair_odd(p_ov95_c)},
        {"market": "Over 3.5 Cartellini", "cat": "cards", "label": "Over 3.5 Cartellini", "prob": round(p_ov35_y * 100, 1), "odd": fair_odd(p_ov35_y)},
        {"market": "Over 4.5 Cartellini", "cat": "cards", "label": "Over 4.5 Cartellini", "prob": round(p_ov45_y * 100, 1), "odd": fair_odd(p_ov45_y)},
    ]

    # Miglior giocata bilanciata (probabilità >= 56% e quota >= 1.30)
    value_picks = [o for o in outcomes if o["prob"] >= 56.0 and o["odd"] >= 1.30]
    best_pick = max(value_picks, key=lambda x: x["prob"]) if value_picks else max(outcomes, key=lambda x: x["prob"])

    return {
        "xg_home": round(xg_h, 2),
        "xg_away": round(xg_a, 2),
        "stats": {
            "corners_home": round(exp_hc, 1),
            "corners_away": round(exp_ac, 1),
            "corners_total": tot_corners,
            "cards_home": round(exp_hy, 1),
            "cards_away": round(exp_ay, 1),
            "cards_total": tot_cards,
            "fouls_home": round(exp_hf, 1),
            "fouls_away": round(exp_af, 1),
            "fouls_total": tot_fouls,
        },
        "outcomes": outcomes,
        "best_pick": best_pick
    }

def main():
    now_utc = datetime.now(timezone.utc)
    start_str = now_utc.strftime("%Y%m%d")
    end_str = (now_utc + timedelta(days=7)).strftime("%Y%m%d")

    # Carica tutti i CSV storici per incrociare anche le squadre di Champions/Europa League
    league_dfs = {}
    all_dfs = []
    for lg in LEAGUES:
        if lg["fd"]:
            df = load_historical_data(lg["fd"])
            if df is not None:
                league_dfs[lg["name"]] = df
                all_dfs.append(df)

    combined_euro_df = pd.concat(all_dfs, ignore_index=True) if all_dfs else None
    all_matches = []

    for lg in LEAGUES:
        print(f"Scaricamento palinsesto: {lg['name']}...")
        espn_url = f"https://site.api.espn.com/apis/site/v2/sports/soccer/{lg['espn']}/scoreboard?dates={start_str}-{end_str}"
        try:
            resp = requests.get(espn_url, headers=HEADERS, timeout=15)
            if resp.status_code != 200:
                print(f"  Status {resp.status_code} per {lg['name']}")
                continue
            events = resp.json().get("events", [])
            print(f"  Trovate {len(events)} partite in {lg['name']}")

            df_to_use = league_dfs.get(lg["name"], combined_euro_df)

            for ev in events:
                comp = ev.get("competitions", [{}])[0]
                competitors = comp.get("competitors", [])
                if len(competitors) < 2:
                    continue

                home_c = next((c for c in competitors if c.get("homeAway") == "home"), competitors[0])
                away_c = next((c for c in competitors if c.get("homeAway") == "away"), competitors[1])

                home_team = home_c.get("team", {})
                away_team = away_c.get("team", {})
                home_name = home_team.get("shortDisplayName") or home_team.get("displayName", "Casa")
                away_name = away_team.get("shortDisplayName") or away_team.get("displayName", "Ospite")
                home_id = home_team.get("id")
                away_id = away_team.get("id")

                # Data e ora in fuso orario italiano (UTC+1 / CET)
                raw_date = ev.get("date", "")
                try:
                    dt_utc = datetime.fromisoformat(raw_date.replace("Z", "+00:00"))
                    dt_it = dt_utc + timedelta(hours=1)
                    date_str = dt_it.strftime("%Y-%m-%d")
                    time_str = dt_it.strftime("%H:%M")
                except Exception:
                    date_str = now_utc.strftime("%Y-%m-%d")
                    time_str = "20:45"

                status_state = ev.get("status", {}).get("type", {}).get("state", "pre")
                status_detail = ev.get("status", {}).get("type", {}).get("shortDetail", "")

                pred = compute_predictions(df_to_use, home_name, away_name)

                # Marcatori reali da ESPN
                scorers_h = get_team_scorers(lg["espn"], home_id, home_name, pred["xg_home"]) if home_id else []
                scorers_a = get_team_scorers(lg["espn"], away_id, away_name, pred["xg_away"]) if away_id else []
                top_scorers = sorted(scorers_h + scorers_a, key=lambda x: x["prob"], reverse=True)[:4]

                all_matches.append({
                    "id": ev.get("id", f"{lg['espn']}_{date_str}_{home_name}"),
                    "league": lg["name"],
                    "date": date_str,
                    "time": time_str,
                    "status": status_state,
                    "status_text": status_detail,
                    "home": home_name,
                    "away": away_name,
                    "home_logo": home_team.get("logo", ""),
                    "away_logo": away_team.get("logo", ""),
                    "scorers": top_scorers,
                    **pred
                })
        except Exception as e:
            print(f"Errore su {lg['name']}: {e}")

    os.makedirs("data", exist_ok=True)
    output = {
        "updated_at": (now_utc + timedelta(hours=1)).strftime("%d/%m/%Y %H:%M"),
        "total_matches": len(all_matches),
        "matches": sorted(all_matches, key=lambda x: (x["date"], x["time"]))
    }

    with open("data/predictions.json", "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    print(f"Completato! Salvate {len(all_matches)} partite totali.")

if __name__ == "__main__":
    main()
