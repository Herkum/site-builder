import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import impersonation from "./dev/impersonation.js";

export default defineConfig(({ mode }) => ({
  // impersonation is dev-server only (apply: "serve"); see dev/impersonation.js.
  plugins: [react(), impersonation(loadEnv(mode, process.cwd(), "DEV_"))],
  // The preview imports ../shared/site.css (the published sites' stylesheet)
  // so the editor shows exactly what goes live.
  server: { fs: { allow: [".."] } },
  // The refactor's component folders (platform-admin/architecture.md) sit
  // beside frontend/, with no node_modules of their own: React always comes
  // from frontend's, one copy for the whole app.
  resolve: { dedupe: ["react", "react-dom"] },
}));
