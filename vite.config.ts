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
  "/desk/librarian": {
    target: "http://127.0.0.1:4319",
    rewrite: (path: string) => path.replace(/^\/desk\/librarian/, ""),
  },
  "/desk/telemetry": {
    target: "http://127.0.0.1:4319",
    rewrite: (path: string) => path.replace(/^\/desk/, ""),
  },
};

export default defineConfig({
  base: "/desk/",
  plugins: [react(), tailwindcss()],
  server: { host: true, allowedHosts: true, proxy: librarian },
  preview: { host: true, allowedHosts: true, proxy: librarian },
});
