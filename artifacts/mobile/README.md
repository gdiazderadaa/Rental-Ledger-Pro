# Gestión Alquiler Turístico - App Móvil

App móvil (iOS/Android) para gestionar tus alquileres vacacionales.

## Requisitos

- Node.js 18+
- Expo CLI: `npm install -g expo-cli`

## Setup

1. **Instalar dependencias:**
   ```bash
   npm install
   ```

2. **Configurar API:**
   - Copia `.env.example` a `.env`
   - Actualiza `EXPO_PUBLIC_API_URL` con tu URL de API

3. **Iniciar la app:**
   ```bash
   npm start
   ```

4. **Ejecutar en:**
   - **iOS:** `i` (requiere macOS + Xcode)
   - **Android:** `a` (requiere emulador Android)
   - **Web:** `w` (development web mode)

## Características

- 📱 **Reservas:** Lista de todos tus alquileres
- 📊 **Resumen:** Resumen financiero (Bruto, IVA, Neto, Limpiezas, Beneficio)
- ⚙️ **Ajustes:** Gestión de períodos de gastos

## Pantallas

### Reservas
- Lista de reservas con huéspedes, fechas y monto neto
- Filtrado por fecha (próximamente)

### Resumen
- KPIs: Bruto, IVA, Neto, Limpiezas, Beneficio
- Desglose por plataforma (Booking, Airbnb, Privado)

### Ajustes
- Crear/editar/eliminar períodos de gastos mensuales
- Sincronización automática con API

## Desarrollo

La app usa:
- **React Native** - Framework móvil
- **Expo Router** - Navegación
- **Axios** - Cliente HTTP
- **TypeScript** - Tipado estático

## Estructura

```
app/
  _layout.tsx         # Layout raíz
  tabs/
    _layout.tsx       # Navegación con tabs
    reservas.tsx      # Pantalla de reservas
    resumen.tsx       # Pantalla de resumen
    ajustes.tsx       # Pantalla de ajustes
lib/
  api.ts              # Cliente API
```

## URLs API

Por defecto: `http://localhost:8080/api`

Endpoints utilizados:
- `GET /reservations` - Lista de reservas
- `GET /year-summary` - Resumen anual
- `GET /settings/expenses` - Períodos de gastos
- `POST /settings/expenses` - Crear período
- `PUT /settings/expenses/:id` - Actualizar período
- `DELETE /settings/expenses/:id` - Eliminar período
