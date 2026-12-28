// Times saved in the club's zone, shown and edited in the browser's (format.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { clubRow, localDate, localRow, setClubZone, setViewerZone, timeRange } from "../src/format.js";

const at = (club, viewer) => {
  setClubZone(club);
  setViewerZone(viewer);
};

test("the same zone changes nothing and adds no zone name", () => {
  at("America/Los_Angeles", "America/Los_Angeles");
  const g = { kind: "practice", date: "2027-03-13", time: "18:00", end_time: "19:30" };
  assert.equal(timeRange(g), "6:00 PM – 7:30 PM");
  assert.deepEqual(clubRow(localRow(g)), g);
});

test("a Pacific game reads in Eastern time, a day later past midnight", () => {
  at("America/Los_Angeles", "America/New_York");
  assert.equal(timeRange({ kind: "game", date: "2027-01-10", time: "18:00" }), "9:00 PM EST");
  assert.equal(localDate({ date: "2027-01-10", time: "22:30" }), "2027-01-11");
  assert.equal(timeRange({ kind: "game", date: "2027-07-10", time: "18:00" }), "9:00 PM EDT");
});

test("a form's values go back to the club's clock, round trip on any day", () => {
  at("America/Chicago", "Pacific/Honolulu");
  for (const date of ["2027-03-14", "2027-11-07", "2027-06-30", "2027-12-31"]) {
    for (const time of ["00:30", "01:30", "03:00", "12:00", "23:45"]) {
      const saved = { kind: "event", date, end_date: date, time, end_time: "23:59", title: "x" };
      assert.deepEqual(clubRow(localRow(saved)), saved, `${date} ${time}`);
    }
  }
});

test("no time, or old free text, moves nothing", () => {
  at("America/Los_Angeles", "America/New_York");
  const allDay = { kind: "event", date: "2027-01-10", time: "" };
  assert.equal(localRow(allDay).date, "2027-01-10");
  assert.equal(timeRange({ date: "2027-01-10", time: "TBD" }), "TBD");
});

test("sign-up sheets use start_time", () => {
  at("America/Denver", "America/Los_Angeles");
  assert.equal(timeRange({ date: "2027-05-01", start_time: "09:00", end_time: "11:00" }, "start_time", "end_time"), "8:00 AM – 10:00 AM PDT");
});
