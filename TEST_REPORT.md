# Student Enquiry CRM — Build & Verification Report

## Environment Separation Notice

Google AI Studio operates inside a Node.js frontend build & preview container without PHP 8.2+ runtime or direct network access to Hostinger's internal MySQL server (`srv1408.hstgr.io`). Accordingly, this report strictly distinguishes between **verified local/build checks** and **live Hostinger production verification steps**—no live Hostinger database test is fabricated.

---

## 1. Local Development & Build Verification (Executed Here)

| Check | Status | Evidence |
| :--- | :--- | :--- |
| TypeScript compilation (`tsc` / `lint_applet`) | Verified during build | Zero type or import errors across all React components, contexts, and API client |
| Vite production static bundle (`npm run build`) | Verified during build | Produces subdirectory-safe relative assets (`./assets/...`) in `dist/` |
| Hostinger deployment ZIP (`scripts/package-hostinger.mjs`) | Verified during build | Generates flat `dist-hostinger/student-enquiry-crm-hostinger.zip` (no nested `enroll/enroll/`) |
| Zero mock data / zero fake writes audit | PASS | `src/services/api.ts` performs real `fetch()` calls only and surfaces explicit errors if PHP backend is unreachable |
| Zero hardcoded credentials audit | PASS | `backend/config/config.php` resolves `DB_PASSWORD` via `getenv()` -> `$_ENV` -> protected `config/secrets.php`; refuses empty password and redacts secrets from logs |
| SQL placeholder & MariaDB compatibility audit | PASS | All PDO statements bind values cleanly; no `?` placeholders used for table/column identifiers; all DDL is idempotent `CREATE TABLE IF NOT EXISTS` |
| Security safeguards audit | PASS | Prepared statements, CSRF header validation, bcrypt hashing, login rate limiting, HMAC/SHA-256 autosave token verification, SVG sanitization, `.htaccess` blocking `config/secrets.php`, CSV formula-injection guard |

---

## 2. Live Hostinger Production Verification Checklist (Execute After Upload)

Run these checks directly on `https://codilearn.com/enroll/` after completing `HOSTINGER_DEPLOYMENT.md`:

- [ ] **Protected Config**: Confirm `public_html/enroll/config/secrets.php` exists with chmod `600`/`640` returning `DB_PASSWORD`, `APP_SECRET`, and `CRON_SECRET`.
- [ ] **Direct Access Blocked**: Confirm `https://codilearn.com/enroll/config/secrets.php`, `/enroll/config/config.php`, and `/enroll/storage/logs/php-errors.log` return HTTP 403 Forbidden.
- [ ] **Composer Dependencies**: Confirm `composer install --no-dev` generated `vendor/autoload.php`.
- [ ] **Installation Wizard & Live DB Tests**: Visit `https://codilearn.com/enroll/install.php` -> verify `Secure DB Password Configured: PASS` (`config/secrets.php`), `Live Hostinger MySQL Connection: PASS`, MariaDB server version displayed, `Read-Only Database Test: PASS` (`utf8mb4`), click **Run Separate Rollback-Based Write Test** -> confirm `PASS` (0 rows committed), then run safe migrations & lock installer (`storage/install.lock` generated).
- [ ] **Homepage & Subdirectory Assets**: Visit `https://codilearn.com/enroll/` -> verify page renders (not blank), CSS/JS load from `/enroll/assets/`, responsive on mobile/tablet/desktop.
- [ ] **API Auth Status**: Visit `https://codilearn.com/enroll/api/auth/status.php` -> confirm HTTP 200 valid JSON (no HTTP 404, no PHP warnings).
- [ ] **Login & Subdirectory Redirects**: Navigate to `https://codilearn.com/enroll/login`, sign in -> confirm redirect to `https://codilearn.com/enroll/admin/dashboard`; refresh dashboard; navigate to `/enroll/admin/enquiries` and `/enroll/admin/settings`; sign out -> confirm redirect to `https://codilearn.com/enroll/login`; visit `/enroll/admin/enquiries` while logged out -> confirm redirect to `https://codilearn.com/enroll/login`.
- [ ] **Database Diagnostics**: Sign in at `/enroll/login`, open `/enroll/admin/diagnostics`, click **Run Live Read/Write Test** -> confirm **OVERALL: PASS** (including InnoDB rollback leaving 0 rows in `crm_database_diagnostics`).
- [ ] **Automatic Autosave**: Open `/enroll/`, enter Full Name + valid 10-digit Indian mobile -> confirm partial record created (`Partial` / `New - Incomplete`) and updated on step advance without duplicate rows.
- [ ] **Complete Enquiry & SMTP**: Complete form submission -> confirm status changes to `New` (`Complete`), unique `ENQ-...` displayed, admin & student emails logged in `crm_email_logs`.
- [ ] **CRM CRUD & Dashboard**: Verify dashboard stats & Recharts charts match live MySQL rows; test status change, counsellor assignment, communication log, follow-up completion, admission conversion, course CRUD, and dynamic website/theme/logo customization.
- [ ] **Exports & CSV Import**: Download CSV, branded PDF, and XLSX files; import a sample CSV and confirm duplicate strategy + batch log.
