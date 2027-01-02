import { useState } from "react";
import { Icon } from "./Icons.jsx";

const PREVIEWS = [
  { label: "Schedule", icon: "calendar", rows: [
    ["12", "U12 practice", "4:30 PM · Riverside Field"],
    ["14", "U14 vs. Westside", "10:00 AM · Field 2"],
    ["15", "Club photo day", "9:00 AM · Clubhouse"],
  ] },
  { label: "Teams", icon: "users", rows: [
    ["U10", "Falcons", "12 players · Coach Taylor"],
    ["U12", "Hawks", "14 players · Coach Rivera"],
    ["U14", "Eagles", "16 players · Coach Chen"],
  ] },
  { label: "Messages", icon: "message", rows: [
    ["JR", "Practice moved to Riverside", "Coach Rivera · U12 Hawks"],
    ["TC", "Saturday’s game is on Field 2", "Coach Chen · U14 Eagles"],
    ["SC", "Bring your jersey for photos", "Club announcement"],
  ] },
];

const FEATURES = [
  ["layout", "Build your club website", "Choose a layout, add your colors and publish. Schedule changes and club news update on your site when you save."],
  ["clipboard", "Open registration", "Set up programs and divisions, collect waivers and track fees. Move players from the waitlist to a team when spots open."],
  ["message", "Keep families in the loop", "Share game times, coordinate volunteers and send team announcements. Parents can see updates for all their children in one place."],
];

function ClubPreview() {
  const [selected, setSelected] = useState(PREVIEWS[0]);
  return (
    <section className="tm-field" aria-label="Interactive example club">
      <div className="tm-preview">
        <div className="tm-club">
          <span><Icon name="shield" size={25} /></span>
          <div>Riverside Soccer Club<small>Spring season</small></div>
        </div>
        <div className="tm-switch" role="group" aria-label="Explore the sample club">
          {PREVIEWS.map((tab) => (
            <button key={tab.label} type="button" aria-pressed={selected === tab} onClick={() => setSelected(tab)}>
              <Icon name={tab.icon} />{tab.label}
            </button>
          ))}
        </div>
        <ul aria-live="polite">
          {selected.rows.map(([mark, title, detail]) => (
            <li key={title}>
              <span>{selected === PREVIEWS[0] && <small>APR</small>}{mark}</span>
              <div>{title}<small>{detail}</small></div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export default function Marketing({ signedIn }) {
  return (
    <div className="tm-public">
      <header>
        <a className="tm-brand" href="/"><span className="logo-mark small" aria-hidden="true" />Team Manager</a>
        <nav aria-label="Main">
          <a href="#features">Features</a>
          <a className="tm-login" href="/login">{signedIn ? "Open dashboard" : "Sign-in"}</a>
        </nav>
      </header>
      <main>
        <div className="tm-hero">
          <div>
            <strong className="tm-kicker">Youth sports management</strong>
            <h1>Your club, <br />ready for <br /><em>game day.</em></h1>
            <p>Run registration, manage rosters and keep families up to date with one home for your club and its website.</p>
            <a className="tm-start" href="/login#/register">Set up your club <span aria-hidden="true">→</span></a>
          </div>
          <ClubPreview />
        </div>
        <section id="features" className="tm-features" aria-label="Club features">
          {FEATURES.map(([icon, title, detail]) => (
            <div key={icon}>
              <Icon name={icon} size={26} />
              <h2>{title}</h2>
              <p>{detail}</p>
            </div>
          ))}
        </section>
      </main>
      <footer>© {new Date().getFullYear()} Team Manager<a href="/login">{signedIn ? "Open dashboard" : "Sign in"}</a></footer>
    </div>
  );
}
