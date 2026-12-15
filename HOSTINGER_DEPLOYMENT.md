# Hostinger Business Shared Hosting Deployment Guide

Target URL: `https://codilearn.com/enroll/`  
Deployment Directory: `public_html/enroll/`  
Database: `u732498060_enroll` on `srv1408.hstgr.io:3306`

## 1. Configure Protected Database Credentials

Never hardcode the database password inside `public_html/enroll/config/config.php`.

`config/config.php` resolves `DB_PASSWORD`, `APP_SECRET`, and `CRON_SECRET` in the following strict priority order:
1. `getenv('DB_PASSWORD')`
2. `$_ENV['DB_PASSWORD']`
3. Protected `public_html/enroll/config/secrets.php` (blocked from HTTP access by both `config/.htaccess` and root `.htaccess`, and never overwritten when extracting the deployment ZIP)

Create `public_html/enroll/config/secrets.php` with permissions `0600` (or `0640`) using `config/secrets.example.php`:

```php
<?php
return [
    'DB_PASSWORD' => 'YOUR_ROTATED_HOSTINGER_DB_PASSWORD',
    'APP_SECRET'  => 'REPLACE_WITH_64_CHAR_RANDOM_HEX',
    'CRON_SECRET' => 'REPLACE_WITH_RANDOM_TOKEN',
];
```

*(Backward-compatible fallback: `../secrm-config/db.php` outside `public_html` is also supported if `getenv()`, `$_ENV`, and `config/secrets.php` are unset.)*

## 2. Upload & Extract the Deployment ZIP

1. Upload `dist-hostinger/student-enquiry-crm-hostinger.zip` into `public_html/enroll/`.
2. Extract the archive **directly inside `public_html/enroll/`**.
3. Verify the extracted layout (confirm there is **no** nested `enroll/enroll/` folder):
   - `public_html/enroll/index.php`
   - `public_html/enroll/index.html`
   - `public_html/enroll/install.php`
   - `public_html/enroll/.htaccess`
   - `public_html/enroll/assets/`
   - `public_html/enroll/api/`
   - `public_html/enroll/app/`
   - `public_html/enroll/config/config.php`
   - `public_html/enroll/database/schema.sql`
   - `public_html/enroll/storage/`
   - `public_html/enroll/composer.json`

## 3. Install PHP Composer Libraries (PHPMailer, Dompdf, PhpSpreadsheet)

Connect via Hostinger SSH and run inside `public_html/enroll/`:

```bash
cd ~/domains/codilearn.com/public_html/enroll
composer install --no-dev --optimize-autoloader
```

Verify `vendor/autoload.php` exists. This enables SMTP notifications, branded PDF downloads, and multi-sheet Excel (`.xlsx`) exports.

## 4. Verify Permissions & PHP Version

- In hPanel -> **Advanced -> PHP Configuration**, confirm PHP **8.2** or **8.3** is active with extensions `pdo`, `pdo_mysql`, `mbstring`, `json`, `fileinfo`, `zip`, `gd`.
- Confirm `storage/`, `storage/logs/`, and `storage/uploads/` are writable (`0750` or `0755`).

## 5. Run the Safe Installer Wizard

1. Open `https://codilearn.com/enroll/install.php` in your browser.
2. Confirm all Server & Hostinger MySQL Pre-Flight Checks show **PASS**.
3. Enter your initial **Super Admin** details (if no Super Admin exists yet) and click **Install CRM & Lock Installer**.
4. Confirm all 5 migration steps report **PASS** and `storage/install.lock` is created.

## 6. Post-Deployment Verification

1. Visit `https://codilearn.com/enroll/` -> verify the public enquiry form loads cleanly with zero blank screen and zero console errors.
2. Visit `https://codilearn.com/enroll/api/auth/status.php` -> verify valid HTTP 200 JSON (`{"success":true,...}`).
3. Visit `https://codilearn.com/enroll/login` and sign in -> confirm redirect stays under `https://codilearn.com/enroll/admin/dashboard` (never `/login/` at domain root).
4. Refresh `/enroll/admin/dashboard`, navigate to `/enroll/admin/enquiries` and `/enroll/admin/settings`, then click **Sign Out** -> confirm redirect to `https://codilearn.com/enroll/login`.
5. While signed out, visit `https://codilearn.com/enroll/admin/enquiries` -> confirm redirect to `https://codilearn.com/enroll/login`.
6. Open **Database Diagnostics** (`/enroll/admin/diagnostics`) and click **Run Live Read/Write Test** -> confirm **OVERALL: PASS**.
7. Configure SMTP under **Settings -> Email Settings** and send a live test email.
8. Verify direct access to `/enroll/config/secrets.php`, `/enroll/config/config.php`, and `/enroll/storage/logs/php-errors.log` returns HTTP 403 Forbidden.

## 7. Optional Hostinger Cron Job (Follow-up Reminders)

In hPanel -> **Advanced -> Cron Jobs**, add a recurring job (every 15 minutes):

```bash
/usr/bin/php /home/u732498060/domains/codilearn.com/public_html/enroll/cron/followup_reminders.php
```
