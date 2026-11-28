// Assemble un seul fichier dist/index.html : style, moteur, interface et données intégrés.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const game = JSON.parse(read('data/game.json'));
try { game.popular = JSON.parse(read('data/popular.json')); } catch { game.popular = null; }
const data = JSON.stringify(game).replace(/</g, '\\u003c');
const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const html = read('src/index.html')
  .replace('/*STYLE*/', () => read('src/style.css'))
  .replace('/*DATA*/', () => data)
  .replace('/*ENGINE*/', () => read('src/engine.js'))
  .replace('/*APP*/', () => read('src/app.js'))
  .replace('/*BUILD*/', () => stamp);
mkdirSync(join(ROOT, 'dist'), { recursive: true });
writeFileSync(join(ROOT, 'dist', 'index.html'), html);
writeFileSync(join(ROOT, 'dist', '.nojekyll'), '');
console.log(`dist/index.html : ${(html.length / 1024).toFixed(0)} Ko`);
