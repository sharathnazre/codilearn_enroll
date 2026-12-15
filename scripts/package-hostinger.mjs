import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const BACKEND_DIR = path.join(ROOT, 'backend');
const OUT_DIR = path.join(ROOT, 'dist-hostinger');
const OUT_FULL_ZIP = path.join(OUT_DIR, 'student-enquiry-crm-hostinger.zip');
const OUT_FRONTEND_ZIP = path.join(OUT_DIR, 'frontend-dist-enroll.zip');
const OUT_MANIFEST = path.join(OUT_DIR, 'DEPLOYMENT_MANIFEST.json');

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
const forbiddenPatterns = [
  '/src/main.tsx',
  '/enroll/src/main.tsx',
  '/src/App.tsx',
  'localhost',
  '.run.app',
  'aistudio.google.com',
  '@vite/client',
];
for (const bad of forbiddenPatterns) {
  if (distHtml.includes(bad)) {
    console.error(`Error: dist/index.html contains forbidden development reference "${bad}".`);
    process.exit(1);
  }
}

const jsMatch = distHtml.match(/src="\/enroll\/(assets\/[^"]+\.js)"/);
const cssMatch = distHtml.match(/href="\/enroll\/(assets\/[^"]+\.css)"/);
if (!jsMatch || !cssMatch) {
  console.error('Error: dist/index.html does not reference compiled /enroll/assets/*.js and /enroll/assets/*.css.');
  process.exit(1);
}

const referencedJsRel = jsMatch[1];
const referencedCssRel = cssMatch[1];
const referencedJsAbs = path.join(DIST_DIR, referencedJsRel);
const referencedCssAbs = path.join(DIST_DIR, referencedCssRel);
if (!fs.existsSync(referencedJsAbs) || !fs.existsSync(referencedCssAbs)) {
  console.error('Error: Referenced compiled JS or CSS file is missing in dist/assets/.');
  process.exit(1);
}

const distAssetsDir = path.join(DIST_DIR, 'assets');
for (const assetFile of fs.readdirSync(distAssetsDir)) {
  if (assetFile.endsWith('.js')) {
    const jsContent = fs.readFileSync(path.join(distAssetsDir, assetFile), 'utf8');
    if (jsContent.includes('/src/main.tsx') || jsContent.includes('jsxDEV')) {
      console.error(`Error: dist/assets/${assetFile} contains development JSX or /src/main.tsx references. Ensure NODE_ENV=production.`);
      process.exit(1);
    }
  }
}

function collectFiles(dirPath, prefix = '') {
  const results = [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const abs = path.join(dirPath, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...collectFiles(abs, rel));
    } else if (entry.isFile()) {
      const buf = fs.readFileSync(abs);
      results.push({
        relative_path: rel,
        hostinger_destination: `public_html/enroll/${rel}`,
        bytes: buf.length,
        sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      });
    }
  }
  return results;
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

// Remove stale generated frontend files in dist-hostinger/ and write fresh compiled dist/ directly into dist-hostinger/
fs.rmSync(path.join(OUT_DIR, 'assets'), { recursive: true, force: true });
fs.rmSync(path.join(OUT_DIR, 'deploy-to-public_html-enroll'), { recursive: true, force: true });
fs.rmSync(path.join(OUT_DIR, 'index.html'), { force: true });
fs.cpSync(DIST_DIR, OUT_DIR, { recursive: true, force: true });

const distFiles = collectFiles(DIST_DIR);
const manifest = {
  generated_at: new Date().toISOString(),
  vite_base: '/enroll/',
  production_url: 'https://codilearn.com/enroll/',
  api_base: 'https://codilearn.com/enroll/backend/api',
  target_hostinger_directory: 'public_html/enroll/',
  src_main_tsx_absent: !distHtml.includes('/src/main.tsx') && !distHtml.includes('/enroll/src/main.tsx'),
  generated_js: `/enroll/${referencedJsRel}`,
  generated_css: `/enroll/${referencedCssRel}`,
  files_to_upload: distFiles,
  preserve_existing_on_hostinger: [
    'backend/',
    'api/',
    'app/',
    'config/',
    'config/secrets.php',
    'storage/',
    'vendor/',
    'index.php',
    'install.php',
    'login.php',
    '.htaccess',
  ],
  do_not_modify: ['public_html/ (WordPress root)'],
};

const manifestJson = JSON.stringify(manifest, null, 2) + '\n';
fs.writeFileSync(OUT_MANIFEST, manifestJson, 'utf8');

// Package 1: Frontend-ONLY compiled dist/ contents + DEPLOYMENT_MANIFEST.json (safe to extract into public_html/enroll/)
const frontendZip = new JSZip();
addDirectoryToZip(frontendZip, DIST_DIR, '');
frontendZip.file('DEPLOYMENT_MANIFEST.json', manifestJson);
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
fullZip.file('DEPLOYMENT_MANIFEST.json', manifestJson);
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

console.log(`Deployment manifest written -> ${OUT_MANIFEST}`);
console.log(`Frontend-only dist/ package: ${Object.keys(frontendZip.files).length} entries -> ${OUT_FRONTEND_ZIP} (${(frontendBuf.length / 1024).toFixed(1)} KB)`);
console.log(`Full Hostinger package: ${Object.keys(fullZip.files).length} entries -> ${OUT_FULL_ZIP} (${(fullBuf.length / 1024).toFixed(1)} KB)`);

