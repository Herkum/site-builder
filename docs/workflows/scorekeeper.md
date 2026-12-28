# Scorekeeper

![Scorekeeper workflow](scorekeeper.svg)

**Who:** anyone a team **tags** as its Scorekeeper (Teams › Scorekeepers,
by an Admin or the team's Team Manager; up to 6 a team). **Not staff**
(decided 2026-12-26, built 2026-12-27): no Staff row, no staff profile,
not in the staff list, and no view of club data, only their teams' games
to score. They **enter and correct the scores of those teams' scheduled
games and nothing else**.

## Workflow

1. An Admin or the team's Team Manager tags your email on the team
   (Teams › Scorekeepers). You're emailed "Keep score for <team>" with a
   sign-in link; you may not have an account yet.
2. Sign in: Home shows **Scores**.
3. **Enter the score** of a game of a team that tags you (Scores: each
   team's games, played first).
4. **Correct a score** the same way, any time.
5. The website updates itself.
6. Untagged (or access disabled in Edit Access): the club is gone from
   your Home.

A coach tagged as Scorekeeper on a team they don't coach enters its scores
from Content, beside their own teams.

## Can see (read-only)

- The tagged teams' games: date, time, opponent, place, scores (Scores)

## Can't

- Add, move, edit or delete a game; change a game's date, time,
  opponent, place or tags (`scores_only` in the schedule Lambda).
- Practices or events, news, rosters, messages, Club Info, or anything
  else of the club; no My Staff Profile.

Related: access.md; architecture.md, "Family roles".
