# Estado de implementación — San Ignacio 2

La rama utiliza exclusivamente Gmail para detectar correos de Airbnb, Booking.com y Vrbo. Outlook/ Microsoft Graph ya no forma parte del runtime ni de la navegación.

## Importaciones

- Nueva sección **Importaciones** en la navegación principal.
- Conexión OAuth de Gmail y estado de la cuenta.
- Sincronización incremental mediante Gmail History API, con recuperación limitada si Gmail expira el cursor y deduplicación por ID de mensaje y por identidad de reserva.
- Importación automática de mensajes completos; los correos incompletos, solicitudes Booking.com y cambios/cancelaciones ambiguos quedan en Pendientes.
- Revisión manual: completar datos, crear/actualizar reserva o ignorar el correo.
- Historial de mensajes procesados, pendientes e ignorados.
- Sincronización manual y análisis/importación histórica.

## Programación periódica

El equipo Vercel está en plan Hobby, que no permite un Cron de Vercel cada cinco minutos. El endpoint queda protegido por `CRON_SECRET`:

`GET https://<API-PREVIEW>/api/integrations/cron`

Debe llamarse cada 5 minutos con la cabecera:

`Authorization: Bearer <CRON_SECRET>`

Configurar el programador externo para que apunte al alias Preview de la API, nunca al dominio Production. El endpoint puede probarse manualmente desde Importaciones con «Sincronizar ahora».

## Variables necesarias en Preview (API)

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_REDIRECT_URI` (debe coincidir exactamente con el callback autorizado en Google)
- `GOOGLE_TOKEN_ENCRYPTION_KEY` (base64 de 32 bytes, estable)
- `CRON_SECRET`
- `INTEGRATION_IMPORT_ENABLED=true`
- `INTEGRATION_IMPORT_ALLOW_NOTIFICATIONS=true` si se quieren push al importar reservas

Las tablas de Gmail se inicializan mediante migraciones y las tablas auxiliares de estado se crean de forma idempotente.

## Conservación de datos

Se retiran las rutas y el runtime de Outlook. No se borran automáticamente las antiguas tablas históricas de Microsoft ni los registros compartidos de mensajes: se conservan para evitar pérdida de datos. Las tablas compartidas siguen siendo utilizadas por Gmail.

## Pruebas antes de producción

- Conectar la cuenta Gmail de prueba.
- Ejecutar «Sincronizar ahora» y confirmar que crea reservas completas y deja excepciones en Pendientes.
- Verificar Booking.com request + confirmation y evitar vinculación ambigua.
- Verificar duplicados, modificaciones y cancelaciones.
- Configurar el programador externo y comprobar una ejecución real cada cinco minutos.
- Verificar notificaciones push y deep links.
- No promover a Production hasta validar correos reales de las tres plataformas.
