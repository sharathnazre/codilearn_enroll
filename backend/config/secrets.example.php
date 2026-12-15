<?php
/**
 * Example Protected Secrets File (copy to config/secrets.php on Hostinger).
 *
 * Deployment path on Hostinger (subdomain document root):
 *   backend/config/secrets.php
 *
 * Security requirements:
 *  - Set file permissions to 0600 or 0640.
 *  - config/.htaccess and root .htaccess block all direct HTTP requests to this file.
 *  - NEVER commit config/secrets.php to version control.
 */

return [
    'DB_PASSWORD' => 'PASTE_YOUR_ROTATED_HOSTINGER_DB_PASSWORD_HERE',
    'APP_SECRET'  => 'PASTE_A_64_CHAR_RANDOM_HEX_APP_SECRET_HERE',
    'CRON_SECRET' => 'PASTE_A_RANDOM_CRON_SECRET_TOKEN_HERE',
];
