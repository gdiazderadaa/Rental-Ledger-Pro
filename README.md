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
AUTH_USER=admin
AUTH_PASSWORD=tu_contraseña_segura
```

Para avisos por correo de los gastos recurrentes, la API reutiliza la cuenta Gmail conectada mediante OAuth. Configura el destinatario y la URL pública:

```
EXPENSES_EMAIL_TO=tu-correo@ejemplo.es
WEB_APP_URL=https://tu-web.ejemplo.es
EXPENSES_TIME_ZONE=Europe/Madrid
```

La autorización OAuth de Gmail solicita lectura de correos y envío (`gmail.readonly` y `gmail.send`). Tras desplegar esta versión, vuelve a conectar Gmail para conceder el nuevo permiso. Los correos se envían solo para recurrencias con el aviso activado. Si falta la configuración o falla Gmail, el gasto pendiente se conserva y el error queda registrado para poder reintentar el aviso desde Gastos.

En **Ajustes → Impuestos** configura por separado el IRNR y el IVA repercutido, con su concepto, porcentaje y fechas de vigencia. Los impuestos de cada reserva se calculan sobre el total pagado por el huésped; si ese importe no está informado (como en los registros históricos), se usa el bruto. El IRNR conserva el 24 % predeterminado cuando no hay una tasa configurada; el IVA repercutido solo se calcula para reservas de plataformas y cuando existe una tasa vigente. Los importes de reservas se tratan como IVA incluido. El IVA deducible se calcula por gasto confirmado usando el porcentaje y la marca de deducibilidad registrados en Gastos.

En **Ajustes → Comisiones de plataformas** se configuran los descuentos que se restan del total pagado por el huésped para calcular el bruto recibido. Los valores iniciales son Booking (15 % de comisión, 1,3 % de pago y 21 % de IVA sobre esos cargos), Airbnb (15,5 %) y Vrbo (12 %).

> Nota: `PORT` es opcional (default: 3000). En Vercel, solo necesitas `DATABASE_URL`.
> `AUTH_USER` y `AUTH_PASSWORD` son opcionales para desarrollo. Si no se configuran, la API no requerirá autenticación.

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
- Aplica la migración `lib/db/drizzle/20261113_add_expense_management.sql` antes de desplegar la nueva gestión de gastos.
- Aplica la migración `lib/db/drizzle/20261113_add_guest_paid_amount.sql` para guardar el total pagado por el huésped.
- Aplica la migración `lib/db/drizzle/20261113_add_platform_commission_config.sql` para configurar comisiones de Booking, Airbnb y Vrbo.
- Usa path aliases (`@workspace/db`, `@workspace/api-zod`) para importar módulos compartidos.
- El proyecto está listo para despliegue en Vercel.

## Despliegue

### API en Render

Para desplegar la API en Render:
1. Crea un nuevo Web Service en Render conectado a tu repositorio
2. Configura:
   - Build Command: `pnpm install && pnpm --filter api run build`
   - Start Command: `node apps/api/dist/index.mjs`
3. Variables de entorno obligatorias:
   - `DATABASE_URL` (PostgreSQL connection string)
4. Variables de entorno opcionales (para autenticación):
   - `AUTH_USER` (Usuario para Basic Auth)
   - `AUTH_PASSWORD` (Contraseña para Basic Auth)

### Web en Vercel

Configura un proyecto en Vercel conectado a tu repositorio:

1. Proyecto Web
   - Root Directory: `.`
   - Install Command: `pnpm install`
   - Build Command: `pnpm --filter web run build`
   - Output Directory: `apps/web/dist`
   - Variable de entorno:
     - `VITE_API_BASE_URL=https://TU-PROYECTO-API.onrender.com`

   Importante para evitar 404 al refrescar rutas (`/reservations`, `/settings`, etc):
   - Si el proyecto Web usa Root Directory `apps/web`, se aplica `apps/web/vercel.json` automáticamente.
   - Si el proyecto Web usa Root Directory `.`, configura este rewrite en Project Settings -> Rewrites:
     - Source: `/(.*)`
     - Destination: `/`

### Cómo se comunican Web y API

- En desarrollo local, la web usa el proxy de Vite (`/api -> http://localhost:3000`).
- En producción, la web usa `VITE_API_BASE_URL` y hace requests a:
  - `https://TU-PROYECTO-API.onrender.com/api/...`

Si cambias dominios, actualiza `VITE_API_BASE_URL` en el proyecto Web.

---

Cualquier archivo innecesario (mock, duplicado, legacy) ha sido eliminado. Si encuentras alguno, puedes borrarlo sin problema.


## Notificaciones push de San Ignacio 2

La rama `feat/web-push-notifications` incorpora notificaciones Web Push para móviles Android y iPhone/iPad. En iOS 16.4 o posterior, el destinatario debe añadir la PWA a la pantalla de inicio y abrirla desde su icono antes de conceder permiso.

Configura en la API:
- `WEB_APP_URL`: URL pública de la PWA; se usa para generar invitaciones.
- `WEB_PUSH_VAPID_PUBLIC_KEY` y `WEB_PUSH_VAPID_PRIVATE_KEY`: claves VAPID P-256. Genera un par con Node.js:
  ```sh
  node -e "const {createECDH}=require('node:crypto');const e=createECDH('prime256v1');e.generateKeys();console.log('WEB_PUSH_VAPID_PUBLIC_KEY='+e.getPublicKey().toString('base64url'));console.log('WEB_PUSH_VAPID_PRIVATE_KEY='+e.getPrivateKey().toString('base64url'))"
  ```
- `WEB_PUSH_SUBJECT`: dirección de contacto VAPID, por ejemplo `mailto:tu-correo@dominio.es`.

Aplica `lib/db/drizzle/20261126_web_push_notifications.sql` en PostgreSQL antes de activar los avisos. En Ajustes → Notificaciones push genera un enlace de un solo uso y 24 horas para cada móvil. Los dispositivos registrados pueden activarse, desactivarse, elegir qué eventos reciben y probarse sin crearles cuentas de administración.
