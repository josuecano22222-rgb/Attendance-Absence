// Bundles the Electron main and preload processes (CommonJS, sandbox-compatible for Electron 45).
// Native addons and optional cloud SDKs stay external (electron-builder packages them from node_modules). The AWS SDK is only used by unzipper's S3 path, which this app never calls.
// Pure-JS dependencies are bundled so ESM-only packages such as fontkit work inside a CommonJS main process.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist', 'electron');
fs.mkdirSync(out, { recursive: true });

// Bundled ESM packages that resolve data files via import.meta.url (e.g. unicode-properties) resolve against the bundle instead.
const common = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  external: ['electron', 'better-sqlite3', '@node-rs/argon2', 'electron-updater', '@aws-sdk/client-s3'],
  sourcemap: true,
  logLevel: 'info',
  define: { 'import.meta.url': '__importMetaUrl' },
  banner: { js: "var __importMetaUrl = require('node:url').pathToFileURL(__filename).href;" },
};
await build({ ...common, entryPoints: [path.join(root, 'electron/main.ts')], outfile: path.join(out, 'main.cjs') });
// The sandboxed preload may only use 'electron' and plain JS: no Node globals, no import.meta shim.
const { define: _d, banner: _b, ...preloadCommon } = common;
await build({ ...preloadCommon, external: ['electron'], entryPoints: [path.join(root, 'electron/preload.ts')], outfile: path.join(out, 'preload.cjs') });

// Migrations are read at runtime from a folder next to the bundle.
fs.cpSync(path.join(root, 'src/infrastructure/db/migrations'), path.join(out, 'migrations'), { recursive: true });
fs.copyFileSync(path.join(root, 'node_modules/unicode-properties/data.trie'), path.join(out, 'data.trie'));
// PDFKit loads its standard font metrics from ./data at runtime, relative to the bundle.
fs.cpSync(path.join(root, 'node_modules/pdfkit/js/data'), path.join(out, 'data'), { recursive: true });
console.log('electron bundle ready:', out);
