# StatsBomb open-data test fixture

A mini copy of the upstream `open-data/data/` folder, holding 3 matches. It mirrors the
upstream layout so the ingest code can point at this directory in place of a real clone.

- Source: https://github.com/statsbomb/open-data (branch `master`)
- Commit: `4b73468fc5b0f1950f9f66fada70ad3a4f9327cb` (2026-09-07)
- `events/`, `lineups/` and `three-sixty/` files are the raw upstream bytes, unmodified
  (byte-checked against the commit-pinned raw URLs).
- `competitions.json` and `matches/{competition_id}/{season_id}.json` hold only the rows
  for the competitions, seasons and matches below. They are re-serialised (indent 2) with
  values unchanged.

## Matches

| match_id | competition (id) | season (id) | match | score | goals excl. shootout | properties |
|---|---|---|---|---|---|---|
| 3795506 | UEFA Euro (55) | 2020 (43) | Italy v England, Final, 2021-07-11 | 1-1 (Italy won 3-2 on pens) | 2 | shootout, has_360 |
| 3930166 | UEFA Euro (55) | 2024 (282) | Portugal v Czech Republic, Group Stage, 2024-06-18 | 2-1 | 3 (2 open play + 1 own goal) | own goal, no 360 |
| 3857267 | FIFA World Cup (43) | 2022 (106) | Ecuador v Senegal, Group Stage, 2022-11-29 | 1-2 | 3 | in-game penalty, corner and free-kick goals, has_360 |

### Why each was chosen

1. **3795506, Euro 2020 final.** Penalty shootout: 10 shots in period 5, 5 scored (Italy
   3, England 2). There are 2 open-play goals in normal time (Shaw 2', Bonucci 66').
   The 360 file has 4303 frames, and every `event_uuid` matches an event.
2. **3930166, Portugal 2-1 Czech Republic.** Own goal: `Own Goal Against` (Hranáč,
   Czech Republic, 68') paired with `Own Goal For` (Portugal, no player). There is no
   Shot event for it. There are also 2 open-play goals (Provod 61', Conceição 90+1').
   360 data exists upstream, but it is left out here to keep the fixture under about
   25 MB. That also gives the tests a match with no 360 file.
3. **3857267, Ecuador 1-2 Senegal (World Cup 2022).** A normal-time penalty opens the
   scoring (Sarr 43', `shot.type` = Penalty, no shot freeze-frame), Ecuador equalise from a
   corner (Caicedo 66') and Senegal win it from a free-kick move (Koulibaly 69'), so the
   match covers opener, equaliser and go-ahead winner states. It has 360 data.

## Licence

Data © StatsBomb, provided under the StatsBomb Open Data licence; see https://github.com/statsbomb/open-data
