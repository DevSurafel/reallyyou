import { build } from "esbuild";
await build({
  entryPoints: { market: "public/market.js", phone: "public/phone.js" }, outdir: "dist", bundle: true, format: "esm", target: "es2022", minify: true,
  external: ["node:*"], absWorkingDir: import.meta.dirname, logLevel: "warning",
});
