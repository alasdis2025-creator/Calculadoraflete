# La app del conductor en Vista móvil

`telefono.html` abre las **pantallas reales** de `apps/mobile/src/ui` en el navegador, dentro de Vista móvil. Al cambiar la app, cambia también acá.
Lo que en el teléfono es de Android se reemplaza: `rn.tsx` (react-native), `mapa.tsx` (el mapa), `expo.ts` (GPS, avisos, permisos), `zonas.ts` (mapas sin conexión) y `runtime.ts` (guardado y envío).

- Camiones, viajes asignados y lugares: los de la cuenta que se mira, con una sesión de solo lectura.
- El viaje y el GPS son **simulados** y viven en memoria: no se guarda ni se envía nada.
- No la revisa `tsc` (react-native no se instala en la web); la arma `vite build`.
