import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";

// The built page is committed to ../web and served by dashboard/server.
// In development, Vite proxies /api to a running dashboard server.
const api = process.env.CC_API ?? "http://127.0.0.1:7480";

export default defineConfig({
  plugins: [vue(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: { outDir: "../web", emptyOutDir: true, sourcemap: false },
  server: {
    port: 5180,
    proxy: { "/api": { target: api, changeOrigin: true }, "/icons": { target: api, changeOrigin: true } },
  },
});
