import { cp, mkdir } from "node:fs/promises";

const files = [
  "background.js", "content.js", "local-engine.html", "options.css", "options.html",
  "options.js", "popup.css", "popup.html", "popup.js", "rewrite.css",
];
const output = "build/chrome";

await mkdir(output, { recursive: true });
await Promise.all(files.map((file) => cp(file, `${output}/${file}`)));
await cp("manifest.chrome.json", `${output}/manifest.json`);
