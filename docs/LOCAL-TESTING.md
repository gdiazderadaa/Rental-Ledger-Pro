# Pruebas locales — notificaciones push San Ignacio 2

Usa una base de datos PostgreSQL y despliegues de prueba separados de producción.

## 1. Configurar API

Copia `apps/api/.env.integrations.example` y configura `DATABASE_URL`, `AUTH_USER`, `AUTH_PASSWORD`, `WEB_APP_URL` y las credenciales Microsoft necesarias para Outlook.

Genera claves VAPID P-256:

```sh
node -e "const {createECDH}=require('node:crypto');const e=createECDH('prime256v1');e.generateKeys();console.log('WEB_PUSH_VAPID_PUBLIC_KEY='+e.getPublicKey().toString('base64url'));console.log('WEB_PUSH_VAPID_PRIVATE_KEY='+e.getPrivateKey().toString('base64url'))"
```

Guarda ambas claves en el entorno de la API. No publiques la clave privada. Configura también `WEB_PUSH_SUBJECT=mailto:tu-correo@dominio.es`.

## 2. Aplicar migraciones

```sh
bash apps/api/scripts/apply-integration-migrations.sh
```

El script aplica las migraciones de integración, incluida `20261126_web_push_notifications.sql`. No lo ejecutes contra producción durante las pruebas.

## 3. Arrancar la aplicación

```sh
pnpm install
pnpm --filter api dev
pnpm --filter web dev
```

Configura `VITE_API_BASE_URL` para que la web llegue a la API. Para notificaciones reales, prueba con HTTPS; los service workers y Web Push requieren un contexto seguro (localhost es válido en desarrollo).

## 4. Registrar un dispositivo

1. Abre Ajustes → Notificaciones push · San Ignacio 2.
2. Genera una invitación y abre el enlace desde el móvil que recibirá los avisos.
3. Introduce el nombre del dispositivo y concede permiso.
4. Comprueba que aparece en la lista de dispositivos de administración.
5. Pulsa «Enviar prueba» y verifica la notificación.

En iPhone/iPad con iOS 16.4 o posterior, primero añade la PWA a la pantalla de inicio y ábrela desde su icono. No basta con mantener Safari abierto.

## 5. Comprobar eventos y navegación

- Crea una reserva: debe llegar «Nueva reserva».
- Modifica una reserva: debe llegar «Reserva modificada».
- Cancela una reserva: debe llegar «Reserva cancelada».
- Pulsa cada notificación: debe abrir la PWA en la reserva correspondiente.
- Repite con la PWA ya abierta y cerrada.
- Desactiva un dispositivo y confirma que deja de recibir avisos.
- Desactiva individualmente cada tipo de evento y comprueba sus preferencias.

## 6. Importación de correos

La importación de Gmail/Outlook se conserva. Los eventos de Outlook procesados automáticamente emiten notificaciones. La importación histórica manual mantiene `INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS=false` por defecto para evitar avisos retroactivos; actívalo solo en una prueba controlada.
