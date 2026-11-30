// Impacchetta l'SDK Firebase per i test end-to-end (in produzione il sito usa il CDN).
import { build } from "esbuild";
await build({
  entryPoints: ["e2e/entry.js"], bundle: true, format: "esm", outfile: "e2e/.cache/firebase-all.js",
  minify: true, logLevel: "error", define: { "process.env.NODE_ENV": '"production"' },
});
