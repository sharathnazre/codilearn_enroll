# Hostinger Business Shared Hosting Deployment Guide

Target URL: `https://codilearn.com/enroll/`  
Deployment Directory: `public_html/enroll/`  
Database: `u732498060_enroll` on `srv1408.hstgr.io:3306`

## 1. Prepare Protected Database Credentials (Outside `public_html`)

Never hardcode the database password inside `public_html/enroll/config/config.php`.

1. In Hostinger hPanel -> **File Manager** (or SSH), navigate one level **above** `public_html` (e.g., `/home/u732498060/domains/codilearn.com/`).
2. Create folder `secrm-config/` with permissions `0700`.
3. Create file `secrm-config/db.php` with permissions `0600` using `config/db.example.php`:

```php
<?php
return [
    'db_host' => 'srv1408.hstgr.io',
    'db_port' => '3306',
    'db_name' => 'u732498060_enroll',
    'db_user' => 'u732498060_enadmin',
    'db_password' => 'YOUR_ROTATED_HOSTINGER_DB_PASSWORD',
    'app_secret' => 'REPLACE_WITH_64_CHAR_RANDOM_HEX',
    'cron_secret' => 'REPLACE_WITH_RANDOM_TOKEN',
];
```

*(Alternative: Configure `DB_PASSWORD` via Hostinger environment variables or `SetEnv DB_PASSWORD "..."` in an Apache config protected from web access.)*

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
3. Sign in at `https://codilearn.com/enroll/admin/login`.
4. Open **Database Diagnostics** (`/admin/diagnostics`) and click **Run Live Read/Write Test** -> confirm **OVERALL: PASS**.
5. Configure SMTP under **Settings -> Email Settings** and send a live test email.
6. Verify direct access to `/enroll/config/config.php` and `/enroll/storage/logs/php-errors.log` returns HTTP 403 Forbidden.

## 7. Optional Hostinger Cron Job (Follow-up Reminders)

In hPanel -> **Advanced -> Cron Jobs**, add a recurring job (every 15 minutes):

```bash
/usr/bin/php /home/u732498060/domains/codilearn.com/public_html/enroll/cron/followup_reminders.php
```
