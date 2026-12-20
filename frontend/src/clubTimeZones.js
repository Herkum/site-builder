export const PACIFIC = "America/Los_Angeles";

// Representative IANA zones keep the selector short while preserving
// regional differences in daylight saving time.
export const CLUB_TIME_ZONES = [
  ["America/New_York", "Eastern"],
  ["America/Chicago", "Central"],
  ["America/Denver", "Mountain"],
  ["America/Phoenix", "Arizona (no daylight saving)"],
  [PACIFIC, "Pacific"],
  ["America/Anchorage", "Alaska"],
  ["America/Adak", "Western Aleutian Islands"],
  ["Pacific/Honolulu", "Hawaii"],
  ["America/Puerto_Rico", "Puerto Rico and U.S. Virgin Islands"],
  ["Pacific/Pago_Pago", "American Samoa"],
  ["Pacific/Guam", "Guam and Northern Mariana Islands"],
];

export function clubTimeZone(zone) {
  return CLUB_TIME_ZONES.some(([id]) => id === zone) ? zone : PACIFIC;
}
