import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const BACKEND_DIR = path.join(ROOT, 'backend');
const OUT_DIR = path.join(ROOT, 'dist-hostinger');
const OUT_ZIP = path.join(OUT_DIR, 'student-enquiry-crm-hostinger.zip');

if (!fs.existsSync(DIST_DIR)) {
  console.error('Error: dist/ does not exist. Run "npm run build" first.');
  process.exit(1);
}

const zip = new JSZip();

function addDirectoryToZip(dirPath, zipPrefix = '') {
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const abs = path.join(dirPath, entry.name);
    const rel = zipPrefix ? `${zipPrefix}/${entry.name}` : entry.name;
    // Never bundle local secret files or install locks (preserves existing Hostinger config/secrets.php on extract)
    if (entry.name === 'secrets.php' || entry.name === 'secrets.local.php' || entry.name === 'install.lock' || entry.name.endsWith('.log')) {
      continue;
    }
    if (entry.isDirectory()) {
      addDirectoryToZip(abs, rel);
    } else if (entry.isFile()) {
      zip.file(rel, fs.readFileSync(abs));
    }
  }
}

// 1. Add compiled static React frontend (index.html, assets/*) at archive root
addDirectoryToZip(DIST_DIR, '');

// 2. Add complete PHP backend (index.php, .htaccess, install.php, app/, api/, config/, database/, cron/, storage/, composer.json)
addDirectoryToZip(BACKEND_DIR, '');

// 3. Ensure empty storage subdirectories exist cleanly inside the ZIP
zip.file('storage/logs/.gitkeep', '');
zip.file('storage/uploads/logos/.gitkeep', '');

// 4. Include top-level documentation inside archive
for (const doc of ['README.md', 'HOSTINGER_DEPLOYMENT.md', 'DATABASE_SETUP.md', 'API_DOCUMENTATION.md', 'TEST_REPORT.md']) {
  const docPath = path.join(ROOT, doc);
  if (fs.existsSync(docPath)) {
    zip.file(doc, fs.readFileSync(docPath));
  }
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 9 } });
fs.writeFileSync(OUT_ZIP, buffer);

const fileCount = Object.keys(zip.files).length;
console.log(`Packaged ${fileCount} files into ${OUT_ZIP} (${(buffer.length / 1024).toFixed(1)} KB).`);
console.log('Extract directly into public_html/enroll/ (no nested enroll/enroll/ folder).');
