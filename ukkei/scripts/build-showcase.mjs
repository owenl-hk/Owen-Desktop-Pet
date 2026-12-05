import { cp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const source = new URL("../public/", import.meta.url);
const ios = process.argv.includes("--ios");
const output = new URL(ios ? "../ios/Ukkei/Web/" : "../showcase-dist/", import.meta.url);
if (ios) await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(source, output, {
  recursive: true,
  filter: (path) => !ios || !path.startsWith(fileURLToPath(source)) ||
    !/^[^/]+\.js$/.test(path.slice(fileURLToPath(source).length)),
});
await build({
  entryPoints: [fileURLToPath(new URL("app.js", source))],
  outfile: fileURLToPath(new URL("app.js", output)),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  minify: true,
  sourcemap: false,
  define: {
    __UKKEI_SHOWCASE__: "true",
    ...(ios ? { __UKKEI_IOS_DEMO__: "true" } : {}),
  },
});
let html = await readFile(new URL("index.html", output), "utf8");
html = html.replaceAll('href="/', 'href="./').replaceAll('src="/', 'src="./');
const offlinePolicy =
  "default-src 'none'; script-src 'self' ukkei:; style-src 'self' ukkei: 'unsafe-inline'; img-src 'self' ukkei: data: blob:; frame-src 'self' ukkei:; manifest-src 'self' ukkei:; base-uri 'none'; form-action 'none'";
if (ios) {
  html = html.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${offlinePolicy}">`);
  const styleFile = new URL("style.css", output);
  const style = await readFile(styleFile, "utf8");
  await writeFile(styleFile, style.replace(/^@import url\("https:\/\/fonts\.googleapis\.com\/[^"]+"\);\r?\n/m, ""));
}
await writeFile(new URL("index.html", output), html);
const manifest = JSON.parse(
  await readFile(new URL("manifest.webmanifest", output), "utf8"),
);
manifest.start_url = manifest.scope = "./";
for (const icon of manifest.icons) icon.src = icon.src.replace(/^\//, "./");
await writeFile(
  new URL("manifest.webmanifest", output),
  JSON.stringify(manifest),
);
// Pages cannot set response headers. Keep the simulated camera document's
// no-network policy in the HTML too (frame-ancestors is header-only).
const cameraFile = new URL("cameras/index.html", output);
let cameras = await readFile(cameraFile, "utf8");
cameras = cameras.replaceAll('="/cameras/', '="./');
if (ios) {
  cameras = cameras.replace(/^[ \t]*<link\b[^>]*href="https:\/\/fonts\.(?:googleapis|gstatic)\.com[^"]*"[^>]*>\r?\n/gm, "");
}
const policy = ios
  ? offlinePolicy
  : "default-src 'self'; connect-src 'none'; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com";
cameras = cameras.replace(
  "<head>",
  `<head><meta http-equiv="Content-Security-Policy" content="${policy}">`,
);
await writeFile(cameraFile, cameras);
if (!ios) await writeFile(new URL(".nojekyll", output), "");
console.log(
  ios
    ? "Built offline iOS Demo: ios/Ukkei/Web/"
    : "Built static showcase: showcase-dist/ (no runtime server or embedded credentials).",
);
