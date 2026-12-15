# Security Specification — Reporte de Requerimientos Pendientes

## 1. Data Invariants
1. **Strict Schema Enforcement**:
   - `/requerimientos/{requerimientoId}` MUST only contain allowlisted keys (`nroRegistro`, `tipoDoc`, `unidad`, `seccion`, `nroDoc`, `fecha`, `sintesis`, `seccionResp`, `destinatario`, `fechaReq`, `estadoCumpl`, `fechaCumpl`, `createdAt`).
   - `/app_users/{userId}` MUST only contain allowlisted keys (`username`, `passcodeHash`, `role`, `seccionAsignada`, `createdAt`), storing only salted PBKDF2 hashes (`passcodeHash`) and never plaintext passcodes.
   - `/app_config/{configId}` MUST only contain allowlisted keys (`encabezadoInstitucional`, `seccionesPlanaMayor`, `destinatarios`, `updatedAt`).
   - `/activity_logs/{logId}` MUST only contain allowlisted keys (`actorUsername`, `actorRole`, `actorSeccion`, `actionType`, `targetRef`, `detail`, `createdAt`) and is append-only (`update: false`).
2. **Path Variable Hardening**: All document IDs (`{requerimientoId}`, `{userId}`, `{configId}`, `{logId}`) MUST match `^[a-zA-Z0-9_\-]+$` and be at most 128 characters.
3. **Bounded Volumetric Limits**:
   - `Requerimiento`: `nroRegistro` 1..30, `tipoDoc` 1..40, `unidad` 1..80, `seccion` 1..80, `nroDoc` 1..40, `fecha` 1..20, `sintesis` 1..1200, `seccionResp` 1..40, `destinatario` 0..60, `fechaReq` 0..20, `estadoCumpl` in `['PENDIENTE', 'CUMPLIÓ', 'NO CUMPLIÓ']`, `fechaCumpl` 0..30.
   - `AppUser`: `username` 2..50, `passcodeHash` 20..200, `role` in `['USUARIO', 'ADMINISTRADOR']`, `seccionAsignada` 0..40.
   - `AppConfig`: `encabezadoInstitucional` 0..160, `seccionesPlanaMayor` list <= 30 items (first item string 1..40 if non-empty), `destinatarios` list <= 60 items (first item string 1..60 if non-empty).
   - `ActivityLog`: `actorUsername` 2..50, `actorRole` in `['USUARIO', 'ADMINISTRADOR']`, `actorSeccion` 0..40, `actionType` in `['CAMBIO_ESTADO', 'CAMBIO_CONTRASENA']`, `targetRef` 1..80, `detail` 1..300.
4. **Temporal & Field Immutability**: `createdAt` MUST equal `request.time` on creation and MUST remain unchanged on update; `updatedAt` in `app_config` MUST equal `request.time`.
5. **Action-Based Update Integrity**:
   - `requerimientos` updates are restricted to either compliance status updates (`['estadoCumpl', 'fechaCumpl']`) or full admin record edits (`['nroRegistro', 'tipoDoc', 'unidad', 'seccion', 'nroDoc', 'fecha', 'sintesis', 'seccionResp', 'destinatario', 'fechaReq', 'estadoCumpl', 'fechaCumpl']`), keeping `createdAt` immutable and enforcing status/date consistency (`estadoCumpl == 'CUMPLIÓ'` requires non-empty `fechaCumpl`).
6. **Bounded Queries**: List queries are bounded by `limit <= 200` on `requerimientos`, `limit <= 100` on `app_users`, `limit <= 20` on `app_config`, and `limit <= 300` on `activity_logs`.

## 2. "Dirty Dozen" Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Shadow Field Injection on Requerimiento**: Valid payload + `{ isApproved: true }` -> Denied by `hasOnly`.
2. **Missing Required Field (`sintesis`)**: Payload omitting `sintesis` -> Denied by `hasAll`.
3. **Spoofed Past Timestamp (`createdAt`)**: Client timestamp instead of `request.time` -> Denied by `createdAt == request.time`.
4. **Oversized `sintesis` (>1200 chars)**: Resource exhaustion -> Denied by `.size() <= 1200`.
5. **Plaintext / Short `passcodeHash` on `app_users`**: `passcodeHash: "1234"` -> Denied by `.size() >= 20`.
6. **Invalid `role` on `app_users`**: `role: "SUPERADMIN"` -> Denied by `role in ['USUARIO', 'ADMINISTRADOR']`.
7. **Shadow Field on `app_users`**: Valid user + `{ isSuperUser: true }` -> Denied by `hasOnly`.
8. **Malicious Document ID (`id` with spaces/symbols)**: Denied by `isValidId`.
9. **Unauthorized `createdAt` Mutation on Update**: Updating `createdAt` -> Denied by `incoming().createdAt == existing().createdAt`.
10. **Inconsistent Date on `PENDIENTE` Update**: Updating `estadoCumpl: 'PENDIENTE'` with non-empty `fechaCumpl: '07-DIC-2026'` -> Denied by consistency rule.
11. **Oversized `seccionesPlanaMayor` Array (>30 items) on `app_config`**: Denied by `.size() <= 30`.
12. **Unbounded List Query**: `getDocs(collection(db, 'requerimientos'))` without `limit <= 200` -> Denied by `request.query.limit <= 200`.
