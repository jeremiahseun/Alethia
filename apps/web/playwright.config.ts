import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";

const webDir = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(webDir, "../api");
const landingDir = path.resolve(webDir, "../landing");

const landingServerScript = [
  'import path from "node:path";',
  "const root = process.cwd();",
  "Bun.serve({",
  '  hostname: "127.0.0.1",',
  "  port: 4173,",
  "  fetch(req) {",
  "    const u = new URL(req.url);",
  '    const reqPath = u.pathname === "/" ? "/index.html" : u.pathname;',
  '    const full = path.resolve(root, "." + reqPath);',
  '    if (!full.startsWith(root)) return new Response("Forbidden", { status: 403 });',
  "    const file = Bun.file(full);",
  "    return file.exists().then((ok) => {",
  '      if (!ok) return new Response("Not found", { status: 404 });',
  "      return new Response(file);",
  "    });",
  "  },",
  "});",
].join(" ");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 180_000,
  expect: {
    timeout: 12_000,
  },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: "http://127.0.0.1:5173",
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
    acceptDownloads: true,
    permissions: ["camera", "microphone"],
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "off",
    launchOptions: {
      args: [
        "--use-fake-ui-for-media-stream",
        "--use-fake-device-for-media-stream",
      ],
    },
  },
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
      },
    },
  ],
  webServer: [
    {
      command:
        "rm -rf .wrangler/state && bunx wrangler d1 migrations apply alethia-db-dev --local -y && bun run db:seed:dev && bunx wrangler dev --local --ip 127.0.0.1 --port 8787",
      cwd: apiDir,
      url: "http://127.0.0.1:8787/api/health",
      reuseExistingServer: false,
      timeout: 90_000,
    },
    {
      command: "bunx vite --host 127.0.0.1 --port 5173",
      cwd: webDir,
      url: "http://127.0.0.1:5173",
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: `bun -e '${landingServerScript}'`,
      cwd: landingDir,
      url: "http://127.0.0.1:4173",
      reuseExistingServer: false,
      timeout: 20_000,
    },
  ],
});
