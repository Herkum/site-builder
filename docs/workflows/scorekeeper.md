# Scorekeeper

![Scorekeeper workflow](scorekeeper.svg)

An Admin or Team Manager can assign up to six Scorekeepers per team in
**Teams › Scorekeepers**. This assignment lets a person enter and correct
scores for scheduled games on those teams. It does not create a staff
record or grant access to other club data.

## Workflow

1. An Admin or the team's Team Manager tags your email on the team
   (Teams › Scorekeepers). You're emailed "Keep score for `<team>`" with a
   sign-in link; you may not have an account yet.
2. Sign in: Home shows **Scores**.
3. **Enter the score** of a game of a team that tags you (Scores: each
   team's games, played first).
4. **Correct a score** the same way, any time.
5. The website updates itself.
6. Removing the assignment ends scoring access for that team. If you
   have no other roles or assignments, the club disappears from Home.

A coach tagged as Scorekeeper on a team they don't coach enters its scores
from Content, beside their own teams.

## Can see (read-only)

- The tagged teams' games: date, time, opponent, place, scores (Scores)

## Can't

- Add, move, edit or delete a game; change a game's date, time,
  opponent, place or tags (`scores_only` in the schedule Lambda).
- Practices or events, news, rosters, messages, Club Info, or anything
  else of the club; no My Staff Profile.

## Related guides

- [Access and permissions](../access.md)
- [Architecture](../architecture.md)
