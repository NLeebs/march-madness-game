# Team stats pipeline - step 4: CBBD vs TeamRankings 2026

Roadmap: `docs/TEAM-STATS-PIPELINE.md` (step 4). A one-time check, no code. **Signed off by the owner on 2026-12-29:** CBBD numbers may reach players.

## Method

- Our transform (step 3) on the recorded 2026 CBBD data, games through March 8 (`until` = `2026-03-09T10:00:00.000Z`), against the published TeamRankings 2026 snapshot. 363 teams; Le Moyne and New Haven are only in CBBD's list, so they are not compared.
- Each set of stats played 200,000 single games between random pairs and 200 full seasons with tournaments (`simulateSeason`, `simulateTournament`), seeded. TeamRankings ran twice with different seeds: the difference between those runs is luck.
- CBBD was also run with one TeamRankings stat put back at a time, to trace each difference to its cause.
- No CBBD calls and no database access: everything came from step 3's recordings.

## Stats

| Stat | Target | Result |
|---|---|---|
| Shooting percentages, two-point attempt share | mean 0.01, worst 0.03 | met: mean at most 0.0006, worst 0.006 |
| Turnovers and fouls per play | same | met: mean at most 0.0008, worst 0.004 |
| Rebound percentages | same | **missed, accepted** (step 3: team rebounds count): mean 0.021, worst 0.046 |
| Possessions | mean 1 | **missed, accepted** (step 3: CBBD's number as is): 2.1 lower |
| RPI rank | Spearman 0.9 | met: 0.9998, worst team 12 places |
| Schedule strength rank | Spearman 0.9 | met: 0.936, worst team 154 places |

## Games and seasons

| | TeamRankings | TeamRankings, second run | CBBD |
|---|---|---|---|
| Points per team | 63.86 | 63.86 | 61.80 |
| Favourite wins | 64.0% | 63.9% | 63.5% |
| Average margin | 11.84 | 11.85 | 11.53 |
| Overtime | 2.7% | 2.8% | 2.8% |
| First-round wins by seeds 9-16, per tournament | 10.88 | 11.00 | 11.06 |
| Champion's average seed | 3.65 | 4.04 | 3.52 |
| Average change in a team's wins (of 30) | - | 0.22 | 0.30 |
| Average change in a team's chance to make the field | - | 0.020 | 0.024 |

- The scoring drop comes from possessions: with TeamRankings' possessions put back, CBBD scores 63.84.
- Putting back TeamRankings' rebounds or schedule strength changes little (points 61.82 and 61.83, favourite wins 63.8% and 63.2%).

## Target replaced

The roadmap also asked for the game engine's statistical checks (`tests/game/playGame.stats.test.ts`) to pass on CBBD data. Their expected values belong to a made-up test league (favourites win 84.7%), so neither source's real stats would match them. The table above replaces that target.

## Approaches

- **A, chosen by the owner:** measure once and record the result here.
- **B:** a permanent comparison command. Not built: the TeamRankings numbers never change again, and step 5 checks each load against the previous snapshot.
