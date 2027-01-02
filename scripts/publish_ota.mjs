import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const outDir = path.join(rootDir, 'ota-bundle');
const pkgPath = path.join(rootDir, 'package.json');

if (!fs.existsSync(distDir)) {
  console.error('[ota:pack] dist/ directory not found. Run npm run build first.');
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
const appVersion = pkg.version || '3.9.0';

function walkDir(dir, base = dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDir(full, base));
    } else if (entry.isFile()) {
      const rel = path.relative(base, full).replace(/\\/g, '/');
      results.push({ full, rel });
    }
  }
  return results;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

// Clean previous ota-bundle directory
if (fs.existsSync(outDir)) {
  fs.rmSync(outDir, { recursive: true, force: true });
}
fs.mkdirSync(outDir, { recursive: true });

const files = walkDir(distDir);
const manifestFiles = [];

for (const { full, rel } of files) {
  // Skip large media/apk artifacts if any accidentally exist in dist
  if (rel.endsWith('.apk') || rel.endsWith('.exe') || rel.endsWith('.dmg')) continue;
  const dest = path.join(outDir, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(full, dest);
  const stat = fs.statSync(full);
  manifestFiles.push({
    path: rel,
    sha256: sha256File(full),
    size: stat.size,
  });
}

// Deterministic bundleId based on combined file hashes + timestamp
const combinedHash = crypto
  .createHash('sha256')
  .update(manifestFiles.map((f) => `${f.path}:${f.sha256}`).join('|'))
  .digest('hex')
  .slice(0, 12);

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const datePart = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
const bundleId = `${appVersion}-${datePart}-${combinedHash}`;

const manifest = {
  bundleId,
  appVersion,
  createdAt: now.toISOString(),
  changelog: Array.isArray(pkg.otaChangelog) ? pkg.otaChangelog : [],
  files: manifestFiles,
};

fs.writeFileSync(
  path.join(outDir, 'manifest.json'),
  JSON.stringify(manifest, null, 2) + '\n',
  'utf8'
);

console.log(`[ota:pack] Packed ${manifestFiles.length} files into ota-bundle/ (bundleId: ${bundleId})`);
