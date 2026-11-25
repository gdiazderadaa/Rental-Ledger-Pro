# Estado de implementación — San Ignacio 2 Web Push

Esta rama sustituye las notificaciones WhatsApp por notificaciones push de navegador/PWA. La importación de reservas desde Gmail y Outlook se conserva.

## Incluido en el código

- PWA identificada como **San Ignacio 2**, con manifest y Service Worker.
- Suscripción Web Push mediante VAPID y almacenamiento de dispositivos en PostgreSQL.
- Invitaciones de registro de un solo uso, con caducidad de 24 horas. Los destinatarios no necesitan usuario ni acceso a la aplicación.
- Administración de dispositivos desde Ajustes: activar/desactivar, elegir nuevas reservas, modificaciones y cancelaciones, enviar prueba y eliminar.
- Notificaciones emitidas al crear reservas manualmente y al actualizar/cancelar reservas.
- La pulsación de una notificación abre la PWA en la reserva correspondiente; si ya está abierta, navega esa ventana.
- Eliminación de las rutas, plantillas, variables y panel de WhatsApp; se conserva la importación de Gmail/Outlook.
- Migración SQL para tablas push y retirada de las antiguas tablas de WhatsApp.

## Configuración pendiente antes de probar

1. Aplicar `lib/db/drizzle/20261126_web_push_notifications.sql` en la base de datos de pruebas.
2. Configurar en la API `WEB_PUSH_VAPID_PUBLIC_KEY`, `WEB_PUSH_VAPID_PRIVATE_KEY`, `WEB_PUSH_SUBJECT` y `WEB_APP_URL`. La generación de claves está documentada en README.md.
3. Desplegar la rama en entornos Preview separados de producción.
4. Generar invitaciones desde Ajustes y registrar los móviles. En iOS 16.4+, instalar la PWA en pantalla de inicio y abrirla desde el icono antes de autorizar notificaciones.

## Verificación pendiente

No se ha ejecutado todavía el build ni una prueba real contra los servicios push de Apple/Google desde este entorno. Deben completarse los checks de GitHub Actions, la prueba de envío en Android y la prueba en iOS instalado como PWA antes de considerar la integración lista para producción.
