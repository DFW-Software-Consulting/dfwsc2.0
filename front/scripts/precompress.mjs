// Writes .gz (and, for hashed JS/CSS, .br) siblings next to the built text files so nginx
// serves them without compressing per request. Run at image build: see front/Dockerfile.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const root = resolve(process.argv[2] ?? "build-dist");
const TEXT = /\.(js|css|html|svg|json|xml|txt|webmanifest)$/;
// nginx only negotiates brotli for these (see front/nginx.conf).
const BROTLI = /^assets\/.*\.(js|css)$/;

function writeIfSmaller(path, compressed, originalSize) {
  if (compressed.length < originalSize) writeFileSync(path, compressed);
}

for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !TEXT.test(entry.name)) continue;
  const path = join(entry.parentPath, entry.name);
  const source = readFileSync(path);
  writeIfSmaller(`${path}.gz`, gzipSync(source, { level: 9 }), source.length);
  if (BROTLI.test(relative(root, path).split(sep).join("/"))) {
    const br = brotliCompressSync(source, {
      params: {
        [constants.BROTLI_PARAM_QUALITY]: 11,
        [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
        [constants.BROTLI_PARAM_SIZE_HINT]: source.length,
      },
    });
    writeIfSmaller(`${path}.br`, br, source.length);
  }
}
