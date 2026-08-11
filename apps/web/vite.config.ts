import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { copyFile } from "fs/promises";

// PORT solo es relevante en desarrollo local
const rawPort = process.env.PORT;
const port = rawPort ? Number(rawPort) : 3000;
if (rawPort && (Number.isNaN(port) || port <= 0)) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const basePath = process.env.BASE_PATH ?? "/";
const packageVersion = process.env.npm_package_version ?? "0.0.0";
const commitSha = process.env.VERCEL_GIT_COMMIT_SHA || process.env.GITHUB_SHA || process.env.COMMIT_SHA || "dev";
const shortSha = commitSha.slice(0, 7);
const buildDate = new Date().toISOString().slice(0, 10);
const uiVersion = `v${packageVersion} (${shortSha})`;
const uiBuildLabel = `${uiVersion} - ${buildDate}`;

function spa404FallbackPlugin() {
  return {
    name: "spa-404-fallback",
    apply: "build" as const,
    async closeBundle() {
      const outDir = path.resolve(import.meta.dirname, "dist");
      const indexFile = path.join(outDir, "index.html");
      const fallbackFile = path.join(outDir, "404.html");
      await copyFile(indexFile, fallbackFile);
    },
  };
}

export default defineConfig({
  define: {
    "import.meta.env.VITE_UI_VERSION": JSON.stringify(uiVersion),
    "import.meta.env.VITE_UI_BUILD": JSON.stringify(uiBuildLabel),
  },
  base: basePath,
  plugins: [
    react(),
    tailwindcss(),
    spa404FallbackPlugin(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "@assets": path.resolve(import.meta.dirname, "..", "..", "attached_assets"),
    },
    dedupe: ["react", "react-dom"],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist"),
    emptyOutDir: true,
  },
  server: {
    port,
    host: "0.0.0.0",
    allowedHosts: true,
    fs: {
      strict: true,
      deny: ["**/.*"],
    },
    proxy: {
      "/api": {
        target: "http://localhost:3000",
        changeOrigin: true,
        secure: false,
      },
    },
  },
  preview: {
    port,
    host: "0.0.0.0",
    allowedHosts: true,
  },
});
