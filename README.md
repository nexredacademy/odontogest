# ODONTOGEST — Gestión de Historias Clínicas Odontológicas Multisucursal (Bolivia)

Aplicación web profesional progresiva (PWA) para la administración clínica y financiera (en Bolivianos — `Bs`) de cadenas odontológicas multisucursal en Bolivia.

## Arquitectura y Seguridad

- **Frontend**: React 19, TypeScript, Tailwind CSS (modo claro y oscuro intercambiable), Vite PWA (`vite-plugin-pwa` + Workbox), generación de documentos PDF (`jspdf` / `jspdf-autotable`) y exportación `.xlsx` (`exceljs`).
- **Backend**: Express + TypeScript con verificación de tokens Firebase ID (`Authorization: Bearer`), autorización estricta en servidor (`ADMIN_GENERAL` y `ODONTOLOGO`), aislamiento por sucursal y por asignación activa de pacientes.
- **Base de Datos**: PostgreSQL administrado (Cloud SQL) mediante Drizzle ORM con 34 tablas normalizadas que separan expediente único (`ODG-000001`), antecedentes médicos (10 preguntas obligatorias + bitácora inmutable), odontograma FDI (32 piezas permanentes + 20 temporales + instantáneas lógicas), planes de tratamiento, atenciones clínicas, cargos/descuentos/pagos/reversos en `Bs` y auditoría.
- **Gobernanza Multi-Administrador e Inmutabilidad**: Múltiples administradores permitidos; solo un administrador puede designar o revocar ese rol en cuentas secundarias; el **Administrador Principal** (`isPrimaryAdmin = true`) está protegido por índice único parcial en PostgreSQL y bloqueo en API contra modificación o eliminación.
- **Modo Offline (PWA)**: Bóveda cifrada por usuario con Web Crypto (`AES-GCM`) en IndexedDB únicamente para expedientes autorizados, cola idempotente (`clientOpUuid`) y detección explícita de conflictos concurrentes con resolución manual.

## Inicialización

El sistema inicia con la base de datos clínica vacía (solo catálogos de roles, piezas FDI, superficies y condiciones base) y presenta un asistente inicial de 3 pasos al primer acceso para configurar institución, primera sucursal y Administrador Principal.

## Retención y Privacidad (Bolivia)

La historia clínica y el registro de auditoría están diseñados bajo conservación de largo plazo, sin borrado físico de expedientes, antecedentes confirmados ni pagos confirmados (las correcciones se registran mediante adendas y reversos auditados).

## Pruebas Automatizadas

```bash
npm test
npm run lint
npm run build
```
