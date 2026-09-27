// Runs a TS tool module through Vite's SSR loader: node tools/pinepeak/run.mjs <module> [args]
import { createServer } from 'vite';
const [, , mod, ...args] = process.argv;
const server = await createServer({
  server: { middlewareMode: true, hmr: false },
  appType: 'custom',
  logLevel: 'error',
});
try {
  const m = await server.ssrLoadModule(mod);
  await m.main(args);
} finally {
  await server.close();
}
