# PHP REST API Documentation

Base URL: `https://codilearn.com/enroll/api/`  
Response Format: `application/json; charset=utf-8`

```json
{
  "success": true,
  "message": "Operation completed successfully",
  "data": {}
}
```

All authenticated state-changing `POST` endpoints require:
- Active session cookie (`SECRM_SESSID`, HttpOnly, SameSite=Lax, Secure over HTTPS)
- `X-CSRF-Token` header obtained from `GET /api/auth/status.php` or `GET /api/settings/public.php`

---

## Authentication (`/api/auth/`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/auth/status.php` | Public | Returns session state, current user, CSRF token, install status |
| `POST` | `/auth/login.php` | Public + CSRF | Rate-limited username/email + password login |
| `POST` | `/auth/logout.php` | Auth + CSRF | Destroys session cookie and rotates CSRF token |
| `GET/POST` | `/auth/profile.php` | Auth | View or update own profile and password |
| `POST` | `/auth/reset-password.php` | Public + CSRF | Request or confirm expiring SHA-256 password reset token |

## Enquiries (`/api/enquiries/`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `POST` | `/enquiries/autosave.php` | Public | Debounced partial save (Name + Indian Mobile); returns `enquiry_code` & `autosave_token`; verifies hashed token on updates |
| `POST` | `/enquiries/create.php` | Public / Admin | Completes partial enquiry or creates new complete enquiry; triggers admin + student emails once |
| `GET` | `/enquiries/list.php` | Auth | Paginated, searchable, multi-filtered, sortable enquiry list (role-scoped) |
| `GET` | `/enquiries/view.php?id=` | Auth | Full enquiry details, interests, notes, follow-ups, admission, activity logs |
| `POST` | `/enquiries/update.php` | `enquiries.edit` | Edit enquiry details |
| `POST` | `/enquiries/delete.php` | `enquiries.delete` | Soft-delete enquiry with audit log |
| `POST` | `/enquiries/status.php` | `enquiries.edit` | Change enquiry pipeline status |
| `POST` | `/enquiries/assign.php` | `enquiries.assign` | Assign counsellor and log history |
| `POST` | `/enquiries/note.php` | `enquiries.edit` | Log structured communication note |
| `POST` | `/enquiries/convert.php` | `enquiries.convert` | Transactional conversion into `crm_admissions` |

## Dashboard (`/api/dashboard/`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/dashboard/statistics.php` | `dashboard.view` | Real MySQL KPI aggregates & follow-up counts (supports `date_from`/`date_to`) |
| `GET` | `/dashboard/charts.php` | `dashboard.view` | Growth trend, course-wise, source-wise, profile split, counsellor performance |
| `GET` | `/dashboard/recent.php` | `dashboard.view` | Recent enquiries, today/overdue/upcoming follow-ups, recent activity |

## Follow-ups (`/api/followups/`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/followups/list.php` | `followups.manage` | Lists follow-ups by `bucket` (`today`, `overdue`, `upcoming`, `completed`, `all`) |
| `POST` | `/followups/create.php` | `followups.manage` | Schedule new follow-up |
| `POST` | `/followups/update.php` | `followups.manage` | Edit or reschedule follow-up |
| `POST` | `/followups/complete.php` | `followups.manage` | Mark follow-up complete with outcome |

## Courses, Categories & Statuses (`/api/courses/`, `/api/statuses/`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/courses/list.php` | Public / Auth | List course categories and courses |
| `POST` | `/courses/create.php` | `courses.manage` | Create course |
| `POST` | `/courses/update.php` | `courses.manage` | Update, toggle, or archive course |
| `GET/POST` | `/courses/categories.php` | Public GET / `courses.manage` POST | Manage course categories |
| `GET` | `/statuses/list.php` | Auth | List enquiry statuses and sources |
| `POST` | `/statuses/save.php` | `statuses.manage` | Add or edit enquiry statuses |

## Settings, Website Customization & Media (`/api/settings/`)
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/settings/public.php` | Public | Safe public website settings, theme, menus, footer, logos, active courses |
| `GET` | `/settings/get.php` | `settings.manage` | Full admin settings with masked SMTP password |
| `POST` | `/settings/update.php` | `settings.manage` | Upsert a settings group (`general`, `header`, `footer`, `enquiry_form`, `autosave`, `email`, `social`) |
| `POST` | `/settings/menus.php` | `settings.manage` | Save primary menu items and dropdown submenus |
| `POST` | `/settings/footer.php` | `settings.manage` | Save footer columns and links |
| `POST` | `/settings/theme.php` | `settings.manage` | Save theme mode, preset, and 15 CSS hex colors |
| `POST` | `/settings/media.php` | `settings.manage` | Upload/replace/remove validated logos & sanitized SVGs |
| `POST` | `/settings/test-email.php` | `settings.manage` | Send live SMTP test email via PHPMailer |
| `GET` | `/settings/email-logs.php` | `settings.manage` | Retrieve SMTP delivery & error logs |

## Users, Reports & Diagnostics
| Method | Endpoint | Access | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/users/list.php` | Auth / `users.manage` | List admins/counsellors and roles |
| `POST` | `/users/save.php` | `users.manage` | Create or update administrator/counsellor |
| `GET/POST` | `/users/roles.php` | `users.manage` | View and edit RBAC role permission matrix |
| `GET` | `/reports/export-csv.php` | `reports.export` | Stream UTF-8 BOM CSV with formula-injection protection |
| `GET` | `/reports/export-pdf.php` | `reports.export` | Stream branded Dompdf landscape PDF with page numbers |
| `GET` | `/reports/export-xlsx.php` | `reports.export` | Stream multi-sheet PhpSpreadsheet `.xlsx` workbook |
| `POST` | `/reports/import-csv.php` | `reports.import` | Validate, deduplicate, and batch-import mapped CSV rows |
| `GET` | `/diagnostics/status.php` | `diagnostics.view` | Live DB host/version/latency/tables/migrations status |
| `POST` | `/diagnostics/database-test.php` | `diagnostics.view` | Real transactional `BEGIN/INSERT/SELECT/ROLLBACK` test + migration check + optional test enquiry |
