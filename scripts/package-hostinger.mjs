import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'dist-hostinger');
const BACKEND_DIR = path.join(ROOT, 'backend');
const OUT_FRONTEND_ZIP = path.join(OUT_DIR, 'enroll-subdomain-frontend.zip');
const OUT_FULL_ZIP = path.join(OUT_DIR, 'enroll-subdomain-full.zip');
const OUT_MANIFEST = path.join(OUT_DIR, 'DEPLOYMENT_MANIFEST.json');

if (!fs.existsSync(OUT_DIR)) {
  console.error('Error: dist-hostinger/ does not exist. Run "npm run build" first.');
  process.exit(1);
}

const outIndexPath = path.join(OUT_DIR, 'index.html');
if (!fs.existsSync(outIndexPath)) {
  console.error('Error: dist-hostinger/index.html is missing.');
  process.exit(1);
}

// Strict subdomain production build verification before packaging
const distHtml = fs.readFileSync(outIndexPath, 'utf8');
const forbiddenPatterns = [
  '/src/main.tsx',
  '/enroll/src/main.tsx',
  '/enroll/assets/',
  'codilearn.com/enroll',
  '/src/App.tsx',
  'localhost',
  '.run.app',
  'aistudio.google.com',
  '@vite/client',
];
for (const bad of forbiddenPatterns) {
  if (distHtml.includes(bad)) {
    console.error(`Error: dist-hostinger/index.html contains forbidden reference "${bad}".`);
    process.exit(1);
  }
}

const jsMatch = distHtml.match(/src="\/(assets\/[^"]+\.js)"/);
const cssMatch = distHtml.match(/href="\/(assets\/[^"]+\.css)"/);
if (!jsMatch || !cssMatch) {
  console.error('Error: dist-hostinger/index.html does not reference compiled /assets/*.js and /assets/*.css.');
  process.exit(1);
}

const referencedJsRel = jsMatch[1];
const referencedCssRel = cssMatch[1];
const referencedJsAbs = path.join(OUT_DIR, referencedJsRel);
const referencedCssAbs = path.join(OUT_DIR, referencedCssRel);
if (!fs.existsSync(referencedJsAbs) || !fs.existsSync(referencedCssAbs)) {
  console.error('Error: Referenced compiled JS or CSS file is missing in dist-hostinger/assets/.');
  process.exit(1);
}

const outAssetsDir = path.join(OUT_DIR, 'assets');
for (const assetFile of fs.readdirSync(outAssetsDir)) {
  if (assetFile.endsWith('.js')) {
    const jsContent = fs.readFileSync(path.join(outAssetsDir, assetFile), 'utf8');
    if (jsContent.includes('/src/main.tsx') || jsContent.includes('jsxDEV')) {
      console.error(`Error: dist-hostinger/assets/${assetFile} contains development JSX or /src/main.tsx references. Ensure NODE_ENV=production.`);
      process.exit(1);
    }
    if (jsContent.includes('codilearn.com/enroll')) {
      console.error(`Error: dist-hostinger/assets/${assetFile} still contains legacy codilearn.com/enroll reference.`);
      process.exit(1);
    }
  }
}

function collectBuildFiles(dirPath, prefix = '') {
  const results = [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.name.endsWith('.zip') || entry.name === 'DEPLOYMENT_MANIFEST.json') {
      continue;
    }
    const abs = path.join(dirPath, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...collectBuildFiles(abs, rel));
    } else if (entry.isFile()) {
      const buf = fs.readFileSync(abs);
      results.push({
        relative_path: rel,
        hostinger_destination: `<enroll.codilearn.com document root>/${rel}`,
        bytes: buf.length,
        sha256: crypto.createHash('sha256').update(buf).digest('hex'),
      });
    }
  }
  return results;
}

function addDirectoryToZip(zip, dirPath, zipPrefix = '', skipPackagedArtifacts = false) {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (skipPackagedArtifacts && (entry.name.endsWith('.zip') || entry.name === 'DEPLOYMENT_MANIFEST.json')) {
      continue;
    }
    // Never bundle local secret files or install locks (preserves existing Hostinger backend/config/secrets.php)
    if (entry.name === 'secrets.php' || entry.name === 'secrets.local.php' || entry.name === 'install.lock' || entry.name.endsWith('.log')) {
      continue;
    }
    const abs = path.join(dirPath, entry.name);
    const rel = zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      addDirectoryToZip(zip, abs, rel, skipPackagedArtifacts);
    } else if (entry.isFile()) {
      zip.file(rel, fs.readFileSync(abs));
    }
  }
}

// Copy and verify MIME-safe subdomain .htaccess into dist-hostinger/
const srcHtaccessPath = path.join(BACKEND_DIR, '.htaccess');
const outHtaccessPath = path.join(OUT_DIR, '.htaccess');
if (!fs.existsSync(srcHtaccessPath)) {
  console.error('Error: backend/.htaccess is missing.');
  process.exit(1);
}
const htaccessContent = fs.readFileSync(srcHtaccessPath, 'utf8');
if (
  !htaccessContent.includes('AddType application/javascript .js .mjs') ||
  !htaccessContent.includes('AddType text/css .css')
) {
  console.error('Error: backend/.htaccess is missing explicit JS/CSS MIME type declarations.');
  process.exit(1);
}
fs.writeFileSync(outHtaccessPath, htaccessContent, 'utf8');

const buildFiles = collectBuildFiles(OUT_DIR);
const manifest = {
  generated_at: new Date().toISOString(),
  vite_base: '/',
  production_url: 'https://enroll.codilearn.com/',
  app_url: 'https://enroll.codilearn.com',
  base_path: '/',
  api_base: 'https://enroll.codilearn.com/backend/api',
  login_url: 'https://enroll.codilearn.com/login/',
  dashboard_url: 'https://enroll.codilearn.com/dashboard/',
  src_main_tsx_absent: !distHtml.includes('/src/main.tsx'),
  legacy_enroll_path_absent: !distHtml.includes('/enroll/'),
  htaccess_mime_types_configured: true,
  generated_js: `/${referencedJsRel}`,
  generated_css: `/${referencedCssRel}`,
  frontend_files: buildFiles,
  preserve_existing_on_hostinger: [
    'backend/config/secrets.php',
    'backend/storage/install.lock',
    'backend/storage/uploads/',
    'backend/ (all working PHP API files)',
    'login.php, install.php, index.php',
    'Hostinger MariaDB u732498060_enroll (all 55 tables and existing records)',
  ],
  do_not_modify: ['public_html/ (WordPress root)', 'public_html/.htaccess'],
};

const manifestJson = JSON.stringify(manifest, null, 2) + '\n';
fs.writeFileSync(OUT_MANIFEST, manifestJson, 'utf8');

// Package 1: Frontend-ONLY compiled build (index.html + assets/* + .htaccess + DEPLOYMENT_MANIFEST.json)
// Does NOT contain any PHP files so extracting it preserves the verified Hostinger backend completely.
const frontendZip = new JSZip();
addDirectoryToZip(frontendZip, OUT_DIR, '', true);
frontendZip.file('DEPLOYMENT_MANIFEST.json', manifestJson);
const frontendBuf = await frontendZip.generateAsync({
  type: 'nodebuffer',
  compression: 'DEFLATE',
  compressionOptions: { level: 9 },
});
fs.writeFileSync(OUT_FRONTEND_ZIP, frontendBuf);

// Package 2: Complete Subdomain Document Root Package matching the exact Hostinger layout:
//   index.html, assets/, index.php, login.php, install.php, .htaccess, backend/*
//   (excludes secrets.php and install.lock so existing Hostinger credentials/locks are never overwritten)
const fullZip = new JSZip();
addDirectoryToZip(fullZip, OUT_DIR, '', true);

for (const rootEntry of ['index.php', 'login.php', 'install.php', '.htaccess']) {
  const srcFile = path.join(BACKEND_DIR, rootEntry);
  if (fs.existsSync(srcFile)) {
    fullZip.file(rootEntry, fs.readFileSync(srcFile));
  }
}

addDirectoryToZip(fullZip, BACKEND_DIR, 'backend', false);
fullZip.file('backend/storage/logs/.gitkeep', '');
fullZip.file('backend/storage/uploads/logos/.gitkeep', '');
fullZip.file('DEPLOYMENT_MANIFEST.json', manifestJson);

const fullBuf = await fullZip.generateAsync({
  type: 'nodebuffer',
  compression: 'DEFLATE',
  compressionOptions: { level: 9 },
});
fs.writeFileSync(OUT_FULL_ZIP, fullBuf);

console.log(`Deployment manifest written -> ${OUT_MANIFEST}`);
console.log(`Frontend-only subdomain ZIP: ${Object.keys(frontendZip.files).length} entries -> ${OUT_FRONTEND_ZIP} (${(frontendBuf.length / 1024).toFixed(1)} KB)`);
console.log(`Full subdomain document-root ZIP: ${Object.keys(fullZip.files).length} entries -> ${OUT_FULL_ZIP} (${(fullBuf.length / 1024).toFixed(1)} KB)`);
