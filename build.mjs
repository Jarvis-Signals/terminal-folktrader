// Build: dist/<target> = shared/ + apps/<target>/
// Pakai: node build.mjs [user|admin]   (tanpa argumen = keduanya)
import { cpSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const TARGETS = ['user', 'admin'];

// Daftar semua file (rekursif) relatif terhadap folder dasar
const listFiles = (dir, base = dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? listFiles(p, base) : [relative(base, p)];
  });

const args = process.argv.slice(2);
const targets = args.length ? args : TARGETS;

for (const target of targets) {
  if (!TARGETS.includes(target)) throw new Error(`Target tidak dikenal: ${target}`);

  const shared = join(ROOT, 'shared');
  const app = join(ROOT, 'apps', target);
  const out = join(ROOT, 'dist', target);

  // File tidak boleh ada di dua tempat (mencegah saling timpa diam-diam)
  const clash = listFiles(app).filter((f) => existsSync(join(shared, f)));
  if (clash.length) throw new Error(`Duplikat di shared/ dan apps/${target}/: ${clash.join(', ')}`);

  rmSync(out, { recursive: true, force: true });
  // Portfolio khusus user: file portfolio* tidak ikut ke build admin
  const filter = (src) => target !== 'admin' || !basename(src).startsWith('portfolio');
  cpSync(shared, out, { recursive: true, filter });
  cpSync(app, out, { recursive: true });
  console.log(`OK  dist/${target}  (${listFiles(out).length} file)`);
}
