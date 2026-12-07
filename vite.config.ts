import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const librarian = {
  "/librarian": {
    target: "http://127.0.0.1:4319",
    rewrite: (path: string) => path.replace(/^\/librarian/, ""),
  },
  "/telemetry": {
    target: "http://127.0.0.1:4319",
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { host: true, allowedHosts: true, proxy: librarian },
  preview: { host: true, allowedHosts: true, proxy: librarian },
});
