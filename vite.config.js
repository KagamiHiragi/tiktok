import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Vite config. During local `netlify dev`, function calls to
// /.netlify/functions/* are proxied automatically by the Netlify CLI.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
  },
});
