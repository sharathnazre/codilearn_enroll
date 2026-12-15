# Student Enquiry & Lead Management CRM

Full-stack, production-ready Student Enquiry & Lead Management CRM built with a **React + TypeScript + Vite** frontend and a **PHP 8.2+ PDO MySQL/MariaDB REST API** backend designed for **Hostinger Business Shared Hosting** at `https://codilearn.com/enroll/`.

## Architecture Overview

- **Frontend (`src/` -> compiled to static `dist/`)**: React 19, TypeScript, Tailwind CSS v4, Recharts, Lucide icons. Builds into static HTML/JS/CSS assets served by Apache + `index.php`—no Node.js runtime required on Hostinger.
- **Backend (`backend/`)**: PHP 8.2+, strict PDO prepared statements, 30-table normalized `crm_*` MySQL/MariaDB schema, RBAC authentication (`Super Admin`, `Admin`, `Counsellor`), CSRF protection, login rate limiting, PHPMailer SMTP notifications, Dompdf PDF exports, PhpSpreadsheet Excel exports, native CSV import/export, and live transactional database diagnostics.
- **Subdirectory Native**: Configured for `/enroll/` (`RewriteBase /enroll/` in `.htaccess` and relative Vite base `./`).

## Key Modules

1. **Public Enquiry Website (`/`)**: Dynamic DB-driven header, dropdown menus, footer, and theme; 5-stage step wizard for Students & Working Professionals; Indian mobile validation (`^[6-9]\d{9}$`); automatic UTM & referrer attribution; debounced PHP AJAX autosave with hashed HMAC session tokens.
2. **Admin Authentication (`/admin/login`)**: Secure sessions (`SECRM_SESSID`), bcrypt password hashing, rate limiting (`crm_login_attempts`), CSRF verification, and token-based password reset.
3. **Admissions Dashboard (`/admin`)**: Real-time MySQL KPIs, date-range filters, Recharts growth/course/source/profile charts, counsellor performance, follow-up queues, and activity timeline.
4. **Enquiry Management (`/admin/enquiries`, `/admin/enquiries/:id`)**: Multi-filter search, column visibility toggles, counsellor assignment, status transitions, communication logs, follow-up scheduling, and transactional admission conversion.
5. **Follow-ups (`/admin/followups`)**: Today, Overdue, Upcoming, and Completed queues with optional Hostinger Cron email reminders (`cron/followup_reminders.php`).
6. **Courses, Categories & Statuses (`/admin/courses`)**: Full CRUD for courses, 22+ categories, and Super Admin enquiry statuses.
7. **Reports & CSV Import (`/admin/reports`)**: Filtered CSV, branded PDF, and multi-sheet XLSX exports plus multi-step CSV import with column mapping and duplicate mobile strategies.
8. **Dynamic Settings (`/admin/settings`)**: 12 configuration tabs including Header, Menu Management, Footer Columns, Logo/Media Uploads, Live 15-Token Theme Editor, SMTP Settings + Test Email + Logs, RBAC Users/Roles, and Database Diagnostics.
9. **Safe Installer & Diagnostics (`/install.php`, `/admin/diagnostics`)**: Non-destructive idempotent migrations (`crm_*` prefix), Super Admin creation, `storage/install.lock`, and transactional `BEGIN -> INSERT -> SELECT -> VERIFY -> ROLLBACK` database diagnostics.

## Local Build & Packaging

```bash
npm install
npm run build
node scripts/package-hostinger.mjs
```

The deployment archive is written to `dist-hostinger/student-enquiry-crm-hostinger.zip`.

See `HOSTINGER_DEPLOYMENT.md`, `DATABASE_SETUP.md`, `API_DOCUMENTATION.md`, and `TEST_REPORT.md` for step-by-step setup and verification.
