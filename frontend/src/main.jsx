import { StrictMode, Suspense, lazy, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { loadOffer } from "./buying.js";
import { isLoggedIn, onTokenChange } from "./auth.js";
import Marketing from "./components/Marketing.jsx";
import "./styles.css";

// The public site doesn't need the editor bundle or the plans API.
const App = lazy(async () => {
  const [app] = await Promise.all([import("./App.jsx"), loadOffer()]);
  return app;
});

function publicPage() {
  const { pathname, hash, search } = window.location;
  const params = new URLSearchParams(search);
  return pathname === "/" && !hash.startsWith("#/") &&
    !["code", "error", "error_description"].some((key) => params.has(key));
}

function subscribe(listener) {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

function Homepage() {
  const signedIn = useSyncExternalStore(onTokenChange, isLoggedIn);
  return <Marketing signedIn={signedIn} />;
}

function Entry() {
  const marketing = useSyncExternalStore(subscribe, publicPage);
  if (marketing) return <Homepage />;
  return <Suspense fallback={<div className="centered-page">Opening Team Manager…</div>}><App /></Suspense>;
}

createRoot(document.querySelector("#root")).render(<StrictMode><Entry /></StrictMode>);
