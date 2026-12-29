import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { loadOffer } from "./buying.js";
import "./styles.css";

// What's for sale decides the sign-in page's Buy a club: read it first.
void loadOffer().finally(() => createRoot(document.querySelector("#root")).render(
  <StrictMode>
    <App />
  </StrictMode>
));
