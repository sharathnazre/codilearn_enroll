import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const BACKEND_DIR = path.join(ROOT, 'backend');
const OUT_DIR = path.join(ROOT, 'dist-hostinger');
const OUT_FULL_ZIP = path.join(OUT_DIR, 'student-enquiry-crm-hostinger.zip');
const OUT_FRONTEND_ZIP = path.join(OUT_DIR, 'frontend-dist-enroll.zip');

if (!fs.existsSync(DIST_DIR)) {
  console.error('Error: dist/ does not exist. Run "npm run build" first.');
  process.exit(1);
}

const distIndexPath = path.join(DIST_DIR, 'index.html');
if (!fs.existsSync(distIndexPath)) {
  console.error('Error: dist/index.html is missing.');
  process.exit(1);
}

// Strict production build verification before packaging
const distHtml = fs.readFileSync(distIndexPath, 'utf8');
const forbiddenPatterns = ['/src/main.tsx', '/src/App.tsx', 'localhost', '.run.app', 'aistudio.google.com', '@vite/client'];
for (const bad of forbiddenPatterns) {
  if (distHtml.includes(bad)) {
    console.error(`Error: dist/index.html contains forbidden development reference "${bad}".`);
    process.exit(1);
  }
}
if (!distHtml.includes('/enroll/assets/')) {
  console.error('Error: dist/index.html does not reference compiled /enroll/assets/ bundles.');
  process.exit(1);
}
const distAssetsDir = path.join(DIST_DIR, 'assets');
if (!fs.existsSync(distAssetsDir)) {
  console.error('Error: dist/assets/ directory is missing.');
  process.exit(1);
}
for (const assetFile of fs.readdirSync(distAssetsDir)) {
  if (assetFile.endsWith('.js')) {
    const jsContent = fs.readFileSync(path.join(distAssetsDir, assetFile), 'utf8');
    if (jsContent.includes('/src/main.tsx') || jsContent.includes('jsxDEV')) {
      console.error(`Error: dist/assets/${assetFile} contains development JSX or /src/main.tsx references. Ensure NODE_ENV=production.`);
      process.exit(1);
    }
  }
}

function addDirectoryToZip(zip, dirPath, zipPrefix = '') {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(dirPath, entry.name);
    const rel = zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name;
    // Never bundle local secret files or install locks (preserves existing Hostinger config/secrets.php on extract)
    if (entry.name === 'secrets.php' || entry.name === 'secrets.local.php' || entry.name === 'install.lock' || entry.name.endsWith('.log')) {
      continue;
    }
    if (entry.isDirectory()) {
      addDirectoryToZip(zip, abs, rel);
    } else if (entry.isFile()) {
      zip.file(rel, fs.readFileSync(abs));
    }
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true });

// Package 1: Frontend-ONLY compiled dist/ package (safe to extract into public_html/enroll/ without overwriting PHP backend)
const frontendZip = new JSZip();
addDirectoryToZip(frontendZip, DIST_DIR, '');
const frontendBuf = await frontendZip.generateAsync({
  type: 'nodebuffer',
  compression: 'DEFLATE',
  compressionOptions: { level: 9 },
});
fs.writeFileSync(OUT_FRONTEND_ZIP, frontendBuf);

// Package 2: Complete Full-Stack Hostinger package (dist/ + PHP backend, excluding config/secrets.php and install.lock)
const fullZip = new JSZip();
addDirectoryToZip(fullZip, DIST_DIR, '');
addDirectoryToZip(fullZip, BACKEND_DIR, '');
fullZip.file('storage/logs/.gitkeep', '');
fullZip.file('storage/uploads/logos/.gitkeep', '');
for (const doc of ['README.md', 'HOSTINGER_DEPLOYMENT.md', 'DATABASE_SETUP.md', 'API_DOCUMENTATION.md', 'TEST_REPORT.md']) {
  const docPath = path.join(ROOT, doc);
  if (fs.existsSync(docPath)) {
    fullZip.file(doc, fs.readFileSync(docPath));
  }
}
const fullBuf = await fullZip.generateAsync({
  type: 'nodebuffer',
  compression: 'DEFLATE',
  compressionOptions: { level: 9 },
});
fs.writeFileSync(OUT_FULL_ZIP, fullBuf);

console.log(`Frontend-only package: ${Object.keys(frontendZip.files).length} files -> ${OUT_FRONTEND_ZIP} (${(frontendBuf.length / 1024).toFixed(1)} KB)`);
console.log(`Full Hostinger package: ${Object.keys(fullZip.files).length} files -> ${OUT_FULL_ZIP} (${(fullBuf.length / 1024).toFixed(1)} KB)`);
