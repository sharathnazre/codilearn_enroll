<?php
/**
 * Example Protected Database Credentials File.
 *
 * RECOMMENDED ON HOSTINGER:
 * Place this file OUTSIDE public_html at:
 *   /home/u732498060/domains/codilearn.com/secrm-config/db.php
 * OR:
 *   /home/u732498060/secrm-config/db.php
 *
 * Set file permissions to 600 (readable only by your Hostinger account user).
 * NEVER commit real credentials to version control.
 */

return [
    'db_host' => 'srv1408.hstgr.io',
    'db_port' => '3306',
    'db_name' => 'u732498060_enroll',
    'db_user' => 'u732498060_enadmin',
    'db_password' => 'PASTE_YOUR_ROTATED_HOSTINGER_DB_PASSWORD_HERE',
    'app_secret' => 'GENERATE_A_64_CHAR_RANDOM_HEX_SECRET_HERE',
    'cron_secret' => 'GENERATE_A_RANDOM_CRON_TOKEN_HERE',
];
