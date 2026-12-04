# ODONTOGEST v2

Plataforma de gestión de historias clínicas odontológicas multisucursal (Bolivia).

- `apps/api`: API (Node.js + TypeScript + PostgreSQL)
- `apps/web`: aplicación web PWA (React + TypeScript)
- `packages/shared`: tipos y reglas compartidas
- `db/init`: inicialización de PostgreSQL (roles)
- `docs`: documentos de diseño
- `legacy/`: prototipo inicial, solo como referencia (no se ejecuta)

## Desarrollo

    cp .env.example .env   # y completar las contraseñas
    docker compose up -d db

Desarrollo en x86_64 y producción en Raspberry Pi 5 (arm64): usar solo imágenes multiarquitectura.
