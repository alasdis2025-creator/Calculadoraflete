# La base en esta PC

En uso desde el 30/12/2026. Supabase quedó intacto, con los datos de ese momento; lo cargado después está solo acá.

PostgreSQL 17.12, gratis y sin tope de espacio. Está en `C:\alas-base`; solo la cuenta de Windows que la instaló y los administradores pueden abrirla, y solo contesta a esta PC (`127.0.0.1:5440`).

| Carpeta | Qué hay |
|---|---|
| `pgsql` | Los programas, del ZIP oficial de EnterpriseDB. No se instaló nada en Windows |
| `datos` | La base. No tocar ni copiar a mano |
| `copias` | Las copias de seguridad |
| `claves.env` | Las claves. No compartir ni subir |
| `env-supabase.txt` | La configuración anterior, por si hay que volver. También tiene claves |

El servidor la prende, la vigila y la apaga con él. Se usa cuando `services/api/.env` tiene:

```
DATABASE_URL=postgres://alas@127.0.0.1:5440/alas
DATABASE_PASSWORD=(PG_APP de claves.env)
DB_HOME=C:/alas-base
BACKUP_TO=(opcional: carpeta de otra unidad; tiene que existir)
```

## Ver las tablas

Ícono **ALAS Base de datos** del Escritorio (pgAdmin). Abrir ALAS → ALAS Fleet → Bases de Datos → alas → Esquemas → public → Tablas. Botón derecho en una tabla → Ver/Editar Datos → Todas las Filas.

Entra con el usuario `mirar`, que solo lee: los cambios se hacen desde el sistema, donde quedan registrados. Su acceso está en `mirar.pass` y la configuración en `pgadmin`.

## Copias

Una por día después de las 20:00, o al prender la PC si a esa hora estaba apagada. Cada una se revisa antes de darla por buena. Se guardan 14 días, después una por semana hasta 8 semanas y una por mes hasta un año.

El panel del Escritorio muestra la última. Por decisión de ALAS (30/12/2026) quedan **solo en el disco interno**: sirven si se borra o se daña algo en la base, pero si se rompe el disco se pierden la base y las copias juntas.

Para guardarlas también afuera, completar `BACKUP_TO`. Si esa unidad no está, el panel lo marca en amarillo: **solo acá**. No van cifradas y tienen datos de personas: la unidad tiene que estar protegida.

```powershell
npm run base -w @alas/api -- copiar
```

## Volver a una copia

1. Apagar el servidor desde el panel (botón derecho en el ícono al lado del reloj).
2. Ejecutar, con el archivo que corresponda:

```powershell
npm run base -w @alas/api -- recuperar C:\alas-base\copias\ARCHIVO.dump --si
```

3. Prender el servidor.

Lo que había antes no se borra: queda aparte dentro de la base, en `antes_…`. Si la copia está dañada, todo queda como estaba. Los teléfonos con la app 0.3.1 o más nueva se dan cuenta y vuelven a mandar los viajes que todavía guardan.
