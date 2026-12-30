# El servidor en una PC propia

Arranca con Windows, sin que nadie inicie sesión. Sirve la API y el panel en la misma dirección.

## Instalar (una vez)

1. Completar `services/api/.env`: ver [SUPABASE.md](SUPABASE.md). Usar un `PORT` libre.
2. Armar el panel:

```powershell
npm run build:web
```

3. Crear el administrador. La contraseña se pide en pantalla y no se ve:

```powershell
npm run create-admin -w @alas/api
```

4. En una PowerShell **como administrador**, dentro de esta carpeta:

```powershell
powershell -ExecutionPolicy Bypass -File servidor\instalar.ps1
```

Si la ventana se abre con otra cuenta, agregar `-Cuenta DOMINIO\usuario`: la que va a correr el servidor.

Revisa la base antes de instalar; si algo falta, avisa y no instala nada. Para sacarlo, `servidor\quitar.ps1`: no borra datos.

## Sin administrador

Arranca al **iniciar sesión** en Windows, no antes. Reemplaza el paso 4:

```powershell
powershell -ExecutionPolicy Bypass -File servidor\inicio.ps1
```

La pantalla se puede bloquear (Windows + L); cerrar sesión lo detiene. Para sacarlo, el mismo comando con `-Quitar`.

## Panel del Escritorio

```powershell
powershell -ExecutionPolicy Bypass -File servidor\panel.ps1 -Instalar
```

Deja el ícono **ALAS Fleet** en el Escritorio y lo abre al iniciar sesión. Muestra servidor, base, internet y acceso desde afuera; si el servidor está apagado, lo prende. Al cerrarlo queda al lado del reloj: ahí, con el botón derecho, se apaga el servidor. Se saca con `-Quitar`.

**App y GitHub** muestran un botón solo cuando falta algo. *Actualizar* firma la app nueva y pide la contraseña de la clave; *Publicar* abre Ajustes → App y la carpeta con el archivo. *Subir* pregunta antes, revisa que no vaya ninguna clave y manda los cambios a `main` (`servidor/subir.ps1`). Si GitHub tiene cambios que faltan acá, no sube nada.

## Qué hace solo

| Pasa esto | Hace esto |
|---|---|
| Se cierra | Lo levanta: 2 s, y espera más si se repite |
| Se cuelga (no contesta en unos 2 minutos) | Lo cierra y lo levanta |
| Se corta internet o la base | Espera y sigue intentando. No reinicia: no serviría |
| El cálculo de km se frena, o usa memoria de más | Avisa y reinicia en 2 minutos. Una vez por hora como máximo |
| Queda poco disco | Borra sus propios registros viejos y avisa |
| Windows pide reiniciarse | Avisa a los administradores |

Son reglas fijas, sin servicios de IA. Todo queda en **Ajustes → Servidor**, donde también se programa un reinicio con aviso. Un reinicio desde ahí no reinicia Windows.

**Sin conexión**, el panel abre igual en los equipos donde ya se usó. Proveedores, conductores, camiones, lugares, rutas, asignaciones, alertas, viajes programados y mensajes quedan en el equipo y salen solos al volver, una sola vez. Pagos, tarifas, usuarios y parámetros piden conexión.

Los registros quedan en `services/api/.data/servidor`, 14 días.

## Actualizar

`npm run build:web` y después **Reiniciar** en Ajustes → Servidor.

## Lo que falta para usarlo desde afuera

- **HTTPS y dirección pública**, a coordinar con IT: [INTERNET.md](INTERNET.md). Hasta entonces abre solo en esta PC, y los teléfonos no pueden enviar.
- **Copias de seguridad.** Con la base en esta PC se hacen solas: [BASE-LOCAL.md](BASE-LOCAL.md). `services/api/.data/app` se copia aparte.
- La PC, el módem y el router, los tres en la UPS.
