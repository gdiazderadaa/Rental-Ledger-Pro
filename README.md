# Rental Ledger Pro

Monorepo minimalista para gestión de alquiler turístico.

## Estructura

- `apps/api/` — API Express + Drizzle ORM (PostgreSQL)
- `apps/web/` — Frontend React + Vite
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



Crea un archivo `.env` en `apps/api/` con:

```
DATABASE_URL=postgres://usuario:contraseña@host:puerto/basededatos
PORT=3000
```

## Comandos principales

### API


Desde la carpeta `apps/api/`:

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

> Nota: Puedes seguir ejecutando `pnpm run dev` desde `apps/api` como antes. Si tienes problemas con rutas, asegúrate de estar en la raíz del monorepo o revisa la configuración de paths en los scripts/builds.

### Web


Desde la carpeta `apps/web/`:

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

## Despliegue en Vercel (API + Web)

Configura **dos proyectos** en Vercel dentro del mismo repositorio:

1. Proyecto API
   - Root Directory: `apps/api`
   - Install Command: `cd ../.. && pnpm install`
   - Build Command: `pnpm run build`
   - Usa `apps/api/vercel.json` para enrutar todo a la function `api/index.ts`.
   - Variables de entorno mínimas:
     - `DATABASE_URL`

2. Proyecto Web
   - Root Directory: `apps/web`
   - Install Command: `cd ../.. && pnpm install`
   - Build Command: `pnpm run build`
   - Variable de entorno:
     - `VITE_API_BASE_URL=https://TU-PROYECTO-API.vercel.app`

### Cómo se comunican Web y API

- En desarrollo local, la web usa el proxy de Vite (`/api -> http://localhost:3000`).
- En producción, la web usa `VITE_API_BASE_URL` y hace requests a:
  - `https://TU-PROYECTO-API.vercel.app/api/...`

Si cambias dominios o preview URLs, actualiza `VITE_API_BASE_URL` en el proyecto Web.

---

Cualquier archivo innecesario (mock, duplicado, legacy) ha sido eliminado. Si encuentras alguno, puedes borrarlo sin problema.
