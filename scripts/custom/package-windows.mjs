// Overlay a completed Electron build onto a local stock v3.8.2 package.
// Produces a reviewable package; installing it is a separate file copy.
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { access, copyFile, cp, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(join(root, 'package.json'));
const asar = await import(pathToFileURL(require.resolve('@electron/asar')).href);
const input = process.argv[2];
if (!input) throw new Error('Pass the path to the stock Cogpit v3.8.2 app.asar');
const output = join(root, 'artifacts/custom-build');
await access(join(root, 'out/main/main.js'));
await mkdir(output, { recursive: true });
const backup = join(output, 'app-stock-3.8.2.asar');
try { await access(backup); } catch { await copyFile(input, backup); }
const staging = join(output, 'package');
await mkdir(staging, { recursive: true });
asar.extractAll(backup, staging);
await cp(join(root, 'out'), join(staging, 'out'), { recursive: true });
await asar.createPackage(staging, join(output, 'custom-app.asar'));
console.log(`Created ${join(output, 'custom-app.asar')}; stock backup retained beside it.`);
