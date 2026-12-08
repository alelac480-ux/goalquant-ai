import json
import math
import os
from datetime import datetime, timedelta
import pandas as pd
import requests

# Campionati principali europei (codici Football-Data.co.uk e OpenFootball)
LEAGUES = [
    {"name": "Serie A", "country": "IT", "fd_code": "I1", "of_code": "it.1"},
    {"name": "Premier League", "country": "EN", "fd_code": "E0", "of_code": "en.1"},
    {"name": "La Liga", "country": "ES", "fd_code": "SP1", "of_code": "es.1"},
    {"name": "Bundesliga", "country": "DE", "fd_code": "D1", "of_code": "de.1"},
    {"name": "Ligue 1", "country": "FR", "fd_code": "F1", "of_code": "fr.1"},
]

# Stagione corrente (es. 2627 per 2026/2027)
SEASON_FD = "2627"
SEASON_OF = "2026-27"

def poisson_prob(lmbda, k):
    return (lmbda ** k) * math.exp(-lmbda) / math.factorial(k)

def normalize_team_name(name):
    """Normalizza i nomi delle squadre tra OpenFootball e Football-Data."""
    mapping = {
        "FC Internazionale Milano": "Inter", "Inter Milan": "Inter",
        "AC Milan": "Milan", "Juventus FC": "Juventus",
        "SSC Napoli": "Napoli", "AS Roma": "Roma", "SS Lazio": "Lazio",
        "Atalanta BC": "Atalanta", "ACF Fiorentina": "Fiorentina",
        "Bologna FC 1909": "Bologna", "Torino FC": "Torino",
        "Manchester City FC": "Man City", "Manchester United FC": "Man United",
        "Arsenal FC": "Arsenal", "Liverpool FC": "Liverpool",
        "Chelsea FC": "Chelsea", "Tottenham Hotspur FC": "Tottenham",
        "Newcastle United FC": "Newcastle", "Aston Villa FC": "Aston Villa",
        "Real Madrid CF": "Real Madrid", "FC Barcelona": "Barcelona",
        "Club Atlético de Madrid": "Ath Madrid", "Athletic Club": "Ath Bilbao",
        "Real Sociedad de Fútbol": "Sociedad", "Real Betis Balompié": "Betis",
        "FC Bayern München": "Bayern Munich", "Borussia Dortmund": "Dortmund",
        "Bayer 04 Leverkusen": "Leverkusen", "RB Leipzig": "RB Leipzig",
        "Paris Saint-Germain FC": "Paris SG", "Olympique de Marseille": "Marseille",
        "AS Monaco FC": "Monaco", "Olympique Lyonnais": "Lyon", "LOSC Lille": "Lille"
    }
    if name in mapping:
        return mapping[name]
    for suffix in [" FC", " CF", " BC", " AC", " SC", " 1909", " 04"]:
        name = name.replace(suffix, "")
    return name.strip()

def calculate_match_probabilities(df, home_team, away_team):
    """Calcola probabilità 1, X, 2, Over 2.5 e Gol tramite Poisson."""
    avg_home_goals = df["FTHG"].mean()
    avg_away_goals = df["FTAG"].mean()

    home_games = df[df["HomeTeam"] == home_team]
    away_games = df[df["AwayTeam"] == away_team]

    if len(home_games) < 3 or len(away_games) < 3:
        # Fallback su media lega se ci sono poche partite giocate
        lambda_home = avg_home_goals
        lambda_away = avg_away_goals
    else:
        home_att = home_games["FTHG"].mean() / avg_home_goals
        home_def = home_games["FTAG"].mean() / avg_away_goals
        away_att = away_games["FTAG"].mean() / avg_away_goals
        away_def = away_games["FTHG"].mean() / avg_home_goals

        lambda_home = home_att * away_def * avg_home_goals
        lambda_away = away_att * home_def * avg_away_goals

    prob_1, prob_x, prob_2 = 0.0, 0.0, 0.0
    prob_over25, prob_btts = 0.0, 0.0

    for i in range(8):
        for j in range(8):
            p = poisson_prob(lambda_home, i) * poisson_prob(lambda_away, j)
            if i > j:
                prob_1 += p
            elif i == j:
                prob_x += p
            else:
                prob_2 += p
            if (i + j) > 2:
                prob_over25 += p
            if i > 0 and j > 0:
                prob_btts += p

    # Normalizzazione
    total = prob_1 + prob_x + prob_2
    prob_1, prob_x, prob_2 = prob_1 / total, prob_x / total, prob_2 / total

    # Simulazione quote di mercato realistiche (con aggio bookmaker ~5%)
    def fair_to_bookie_odd(prob):
        prob = max(0.05, min(0.92, prob))
        return round((1 / prob) * 0.95, 2)

    outcomes = [
        {"market": "1", "label": f"1 ({home_team})", "prob": round(prob_1 * 100, 1), "odd": fair_to_bookie_odd(prob_1)},
        {"market": "X", "label": "X (Pareggio)", "prob": round(prob_x * 100, 1), "odd": fair_to_bookie_odd(prob_x)},
        {"market": "2", "label": f"2 ({away_team})", "prob": round(prob_2 * 100, 1), "odd": fair_to_bookie_odd(prob_2)},
        {"market": "Over 2.5", "label": "Over 2.5 Gol", "prob": round(prob_over25 * 100, 1), "odd": fair_to_bookie_odd(prob_over25)},
        {"market": "Gol", "label": "Gol (Entrambe segnano)", "prob": round(prob_btts * 100, 1), "odd": fair_to_bookie_odd(prob_btts)},
    ]

    best_pick = max(outcomes, key=lambda x: x["prob"])

    return {
        "xg_home": round(lambda_home, 2),
        "xg_away": round(lambda_away, 2),
        "outcomes": outcomes,
        "best_pick": best_pick
    }

def main():
    today = datetime.utcnow().date()
    max_date = today + timedelta(days=7)
    all_matches = []

    for league in LEAGUES:
        try:
            # 1. Scarica storico risultati stagionali
            csv_url = f"https://www.football-data.co.uk/mmz4281/{SEASON_FD}/{league['fd_code']}.csv"
            df = pd.read_csv(csv_url)
            df = df.dropna(subset=["HomeTeam", "AwayTeam", "FTHG", "FTAG"])

            # 2. Scarica calendario partite future da OpenFootball
            of_url = f"https://raw.githubusercontent.com/openfootball/football.json/master/{SEASON_OF}/{league['of_code']}.json"
            resp = requests.get(of_url, timeout=15)
            if resp.status_code != 200:
                continue
            schedule = resp.json().get("matches", [])

            for m in schedule:
                match_date = datetime.strptime(m["date"], "%Y-%m-%d").date()
                if today <= match_date <= max_date:
                    home = normalize_team_name(m["team1"])
                    away = normalize_team_name(m["team2"])
                    stats = calculate_match_probabilities(df, home, away)

                    all_matches.append({
                        "id": f"{league['fd_code']}_{m['date']}_{home}_{away}".replace(" ", ""),
                        "league": league["name"],
                        "country": league["country"],
                        "date": m["date"],
                        "time": m.get("time", "15:00"),
                        "home": home,
                        "away": away,
                        **stats
                    })
        except Exception as e:
            print(f"Errore su {league['name']}: {e}")

    os.makedirs("data", exist_ok=True)
    output = {
        "updated_at": datetime.utcnow().strftime("%Y-%m-%d %H:%M UTC"),
        "matches": sorted(all_matches, key=lambda x: (x["date"], x["time"]))
    }

    with open("data/predictions.json", "w", encoding="utf-8") as f:
        json.dump(output, f, ensure_ascii=False, indent=2)

    print(f"Salvate {len(all_matches)} partite in data/predictions.json")

if __name__ == "__main__":
    main()
