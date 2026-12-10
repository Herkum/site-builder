import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // The preview imports ../shared/site.css (the published sites' stylesheet)
  // so the editor shows exactly what goes live.
  server: { fs: { allow: [".."] } },
});
