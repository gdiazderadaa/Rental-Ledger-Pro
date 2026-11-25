# Pruebas locales — San Ignacio 2

Usa una base de datos PostgreSQL y despliegues de prueba separados de producción.

## 1. Configurar API

Configura `DATABASE_URL`, `AUTH_USER`, `AUTH_PASSWORD`, las credenciales OAuth de Gmail y las variables Web Push. No incluyas secretos en Git.

Genera claves VAPID P-256:

```sh
node -e "const {createECDH}=require('node:crypto');const e=createECDH('prime256v1');e.generateKeys();console.log('WEB_PUSH_VAPID_PUBLIC_KEY='+e.getPublicKey().toString('base64url'));console.log('WEB_PUSH_VAPID_PRIVATE_KEY='+e.getPrivateKey().toString('base64url'))"
```

## 2. Aplicar migraciones

```sh
bash apps/api/scripts/apply-integration-migrations.sh
```

No ejecutes las migraciones contra producción durante las pruebas.

## 3. Arrancar la aplicación

```sh
pnpm install
pnpm --filter api dev
pnpm --filter web dev
```

Configura `VITE_API_BASE_URL` para que la web llegue a la API. Gmail OAuth y Web Push requieren HTTPS; localhost es válido en desarrollo.

## 4. Conectar Gmail y probar importaciones

1. Abre **Importaciones → Configuración**.
2. Conecta la cuenta Gmail que recibe los mensajes de las plataformas.
3. Usa «Sincronizar ahora» para ejecutar una comprobación.
4. Comprueba que las confirmaciones completas crean reservas automáticamente.
5. Comprueba que correos incompletos y solicitudes Booking.com aparecen en Pendientes.
6. Completa los datos y guarda la reserva; revisa el Historial y que no se duplique al sincronizar otra vez.

## 5. Programador externo

Vercel Hobby no permite Cron cada cinco minutos. Configura un servicio externo para llamar a `GET /api/integrations/cron` cada cinco minutos con `Authorization: Bearer <CRON_SECRET>`. Usa exclusivamente el alias Preview de la API durante las pruebas.

## 6. Notificaciones push

1. Abre Ajustes → Notificaciones push · San Ignacio 2.
2. Genera una invitación y abre el enlace desde el móvil.
3. Concede permiso y comprueba que aparece el dispositivo.
4. Prueba nueva reserva, modificación y cancelación.
5. Pulsa cada notificación y confirma que abre la reserva correcta.
