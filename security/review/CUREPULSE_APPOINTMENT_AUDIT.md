# CurePulse Public & Staff Appointment System Audit (`CUREPULSE_APPOINTMENT_AUDIT.md`)

**Phase:** 4 — Public Booking, Dynamic Slots, Conflict Protection & Post-Booking Account Linking  
**Files Audited:** `Frontend/index.html`, `Frontend/public-appointment.html`, `Frontend/pages/appointments.html`, `Frontend/assets/js/appointments.js`, `Frontend/assets/js/app.js`, `backend/src/controllers/appointmentController.js`, `backend/src/routes/appointmentRoutes.js`

---

## 1. Root Causes Previously Causing Redirection & Static Slot Issues

1. **Login / Dashboard Redirect on Public Appointment:** Checked `index.html`, `public-appointment.html`, and `app.js`:
   - `index.html` links directly to `public-appointment.html` (`nav-book` and CTA).
   - `public-appointment.html` carries `data-public-page="public-appointment"` with **no `data-protected="true"`** and does **not** invoke `CP.requireLogin(...)`.
   - `appointments.js` only runs `loadPublicBookingPage()` automatically on `public-appointment.html` and only runs `CP.loadManagementPage()` when explicitly invoked on `pages/appointments.html`.
   - Logged-out visitors, logged-in patients, and logged-in admins can open and submit `public-appointment.html` without any forced redirect (`public-appointment.test.js` verified).

2. **Static Time Select & Missing Horizon/Concurrency Safeguards (Resolved):**
   - Replaced static time dropdown options with dynamic upcoming dates (`availableDates`, configurable horizon `14` days default via `hospital_settings`) and per-doctor, per-date slot queries (`GET /api/appointments/public/slots?doctor_id=...&date=...`).
   - Added real slot state rendering (`Available`, `Booked`, `Unavailable` — disabling closed weekdays, blocked doctor dates, already booked slots, and past times for today).
   - Added staff/doctor schedule configuration API (`GET/PUT /api/appointments/schedule-config`) and UI panel (`#scheduleConfigPanel` in `Frontend/pages/appointments.html`) plus `doctor_schedules` + partial unique index `uq_appointments_active_doctor_slot` (`WHERE status IN ('scheduled', 'confirmed')`) handling PostgreSQL `23505` -> `409 Conflict`.
   - Added `#bookingConfirmationPanel` (`Successful Appointment Booked` details card + inline `"Create Your CurePulse Account"` linking guest `users` rows via `auth_user_id` + `"Skip for Now"`).

---

## 2. Phase 4 Security & Privacy Guarantees

- Public endpoints (`GET /api/appointments/public/options`, `GET /api/appointments/public/slots`, `POST /api/appointments/public`) never expose private patient records (`users`/`patients`/`appointments` row payloads remain masked; only department names, doctor display names/specializations, and slot status booleans are returned).
- Booking status is strictly forced server-side to `"scheduled"`; client-submitted statuses or fee overrides are ignored.
- Staff emails are blocked from guest appointment hijacking (`409`).
- Protected `/api/appointments*` portal routes remain guarded by `authMiddleware`, `authorizeRoles`, and `requirePatientScope`.
