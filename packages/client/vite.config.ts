import { defineConfig, type Plugin } from "vite";

/**
 * Dev only. This game has no service worker, but another project that once ran on localhost:5173 may have left one in
 * the browser, and it keeps answering normal reloads with that project's cached page. Browsers look for a new version of
 * the worker's script on page load: give them one that removes itself and reloads the tab.
 */
const removeForeignServiceWorker = (): Plugin => ({
  name: "remove-foreign-service-worker",
  apply: "serve",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (!/^\/(service-worker|sw)\.js(\?|$)/.test(req.url ?? "")) return next();
      res.setHeader("Content-Type", "text/javascript");
      res.setHeader("Cache-Control", "no-store");
      res.end(`self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  await self.registration.unregister();
  for (const c of await self.clients.matchAll({ type: "window" })) c.navigate(c.url);
})()));
`);
    });
  },
});

export default defineConfig({
  plugins: [removeForeignServiceWorker()],
  server: { host: true, port: 5173 },
  worker: { format: "es" },
});
