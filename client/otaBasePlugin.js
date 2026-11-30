import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { listFiles } from "./standalone-packs.js";

const MANIFEST_NAME = "ota-base.json";
const tauriConfig = new URL("./src-tauri/tauri.conf.json", import.meta.url);

// Match Python's JSON escaping and Unicode code point ordering, including numeric filenames.
function jsonPath(path) {
  return JSON.stringify(path).replace(/[\u007f-\uffff]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

async function writeBaseManifest(outDir) {
  const paths = listFiles(outDir).filter((path) => path !== MANIFEST_NAME);
  paths.sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)));
  const entries = [];
  for (const path of paths) {
    const hash = createHash("sha256");
    let size = 0;
    for await (const chunk of createReadStream(resolve(outDir, path))) {
      hash.update(chunk);
      size += chunk.length;
    }
    entries.push(`${jsonPath(path)}:${JSON.stringify({ sha256: hash.digest("hex"), size })}`);
  }

  const files = `{${entries.join(",")}}`;
  const baseBuildId = createHash("sha256").update(files).digest("hex");
  const { version } = JSON.parse(await readFile(tauriConfig, "utf8"));
  const manifest = `{"kind":"asoultappo.ota.base.v1","shellVersion":${JSON.stringify(version)},"baseBuildId":"${baseBuildId}","files":${files}}`;
  await writeFile(resolve(outDir, MANIFEST_NAME), `${manifest}\n`);
}

/** @returns {import("vite").Plugin} */
export function otaBasePlugin() {
  let outDir;
  let written = false;
  return {
    name: "asoultappo-ota-base",
    apply: "build",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      written = true;
    },
    closeBundle: {
      order: "post",
      sequential: true,
      async handler() {
        if (!written) return;
        written = false;
        await writeBaseManifest(outDir);
      },
    },
  };
}
