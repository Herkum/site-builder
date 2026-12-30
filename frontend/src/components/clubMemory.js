// The club last open on this browser. Storage can be blocked; Home then
// opens the first club.
const LAST_CLUB = "home_club";

export function lastClub() {
  try {
    return window.localStorage.getItem(LAST_CLUB);
  } catch {
    return null;
  }
}

export function rememberClub(id) {
  try {
    window.localStorage.setItem(LAST_CLUB, id);
  } catch {
    // Not remembered; the switch still works.
  }
}
