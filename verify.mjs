// Cek integritas build: isi dist/ harus identik (SHA-256) dengan baseline.sha256 (v1.5.6-r13).
// Setelah kamu mengubah kode, file yang diubah memang akan dilaporkan BEDA.
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const lines = readFileSync(join(ROOT, 'baseline.sha256'), 'utf8').trim().split('\n');
let bad = 0;

for (const line of lines) {
  const [hash, file] = line.split(/\s+/);
  const path = join(ROOT, 'dist', file);
  const ok = existsSync(path) && createHash('sha256').update(readFileSync(path)).digest('hex') === hash;
  if (!ok) { bad++; console.log(`BEDA  ${file}`); }
}

console.log(`${lines.length - bad}/${lines.length} file identik dengan aslinya`);
process.exit(bad ? 1 : 0);
