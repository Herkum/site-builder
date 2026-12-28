import { IconLabel, WithTooltip } from "./Icons.jsx";

// What tables show in a cell.

// A date in a table, as a tile: "28 Dec". Its tooltip is the whole date.
export function DateCell({ date }) {
  if (!date) return "—";
  const d = new Date(`${date}T12:00:00`);
  return (
    <WithTooltip className="home-list-date date-cell" label={d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}>
      <strong>{d.getDate()}</strong>
      {d.toLocaleDateString(undefined, { month: "short" })}
    </WithTooltip>
  );
}

// Longer text behind an icon in a table's row, and the album it links to.
export function NoteIcon({ text }) {
  return <IconLabel className="grid-icon" icon="note" label={text.length > 300 ? `${text.slice(0, 300)}…` : text} />;
}
