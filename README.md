# Rental Ledger Pro

Monorepo minimalista para gestión de alquiler turístico.

## Estructura

- `api/` — API Express + Drizzle ORM (PostgreSQL)
- `web/` — Frontend React + Vite
- `lib/` — Paquetes compartidos (db, api-zod, etc)

## Requisitos
- Node.js 20+
- pnpm 8+
- PostgreSQL (base de datos real)

## Instalación

1. Clona el repositorio y entra en la carpeta raíz.
2. Instala dependencias:
   ```sh
   pnpm install
   ```

## Variables de entorno

Crea un archivo `.env` en `api/` con:

```
DATABASE_URL=postgres://usuario:contraseña@host:puerto/basededatos
PORT=3000
```

## Comandos principales

### API

Desde la carpeta `api/`:

- Compilar:
  ```sh
  pnpm run build
  ```
- Desarrollar (compila y ejecuta):
  ```sh
  pnpm run dev
  ```
- Producción:
  ```sh
  pnpm run build && pnpm start
  ```

La API estará disponible en `http://localhost:3000/api/healthz`.

### Web

Desde la carpeta `web/`:

- Desarrollar:
  ```sh
  pnpm run dev
  ```
- Compilar:
  ```sh
  pnpm run build
  ```
- Previsualizar build:
  ```sh
  pnpm run serve
  ```

## Notas
- Los paquetes en `lib/` deben compilarse si se modifican.
- Usa path aliases (`@workspace/db`, `@workspace/api-zod`) para importar módulos compartidos.
- El proyecto está listo para despliegue en Vercel.

---

Cualquier archivo innecesario (mock, duplicado, legacy) ha sido eliminado. Si encuentras alguno, puedes borrarlo sin problema.
