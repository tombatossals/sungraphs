# Estación meteorológica en sungraphs

## Intención
Hay una estación Shelly Ecowitt WS90 (MAC `08:b9:5f:d1:b7:fe`) en el exterior que emite por BLE (BTHome v2, ~cada 9 s): temperatura, humedad, punto de rocío, presión, viento (medio y racha), dirección, lluvia, UV, luz y batería. Se quiere muestrear cada 10 minutos junto con la energía y ver en la web cómo evoluciona el día (temperatura, viento, lluvia…), y además ver la luz y la temperatura sobre la curva de producción para relacionar el tiempo con lo que dan las placas.

## Objetivos / no-objetivos / anti-objetivos
- Objetivo: serie diaria de las magnitudes de la estación en `data/`, con el mismo ritmo (10 min) y formato que el resto.
- Objetivo: bloque «Meteo» aparte en la web, sincronizado con el timelapse de la cámara (mismo `markerTime` que `EnergyFlowChart`).
- Objetivo: luz y temperatura superpuestas en el panel «Producción» de `EnergyFlowChart`.
- No-objetivo (decisión mía): cambios en `bot.py` y en `history.json`; la meteo no es un dispositivo de producción. Se puede añadir después.
- No-objetivo: datos en tiempo real en la web, depender de la nube de Shelly.
- Anti-objetivo: que una estación callada se registre como un valor válido (dato viejo repetido); que un fallo de la estación o de la pasarela rompa la recogida del resto de dispositivos.

## Restricciones y hechos medidos (2026-12-09)
- Ningún Shelly con componentes BTHome (Gen3/Pro) la oye bien: mejor media −90 dBm (`.70`, `.13`); el Pro 3EM `.25` −94 dBm con ~90 % de paquetes.
- Junto a la estación hay una Shelly BLU Gateway (`192.168.5.98`, `SNGW-BT01`, Gen2, fw 1.7.6). No tiene componentes BTHome (no hay `BTHome.*` en `Shelly.ListMethods`) pero sí `Script`, `KVS` y servidor HTTP de scripts. BLE activado con observer.
- Objetos BTHome que emite la estación (vistos vía `BTHomeDevice.GetKnownObjects` en `.25`): `0x01` batería, `0x04` presión, `0x05` luz, `0x08` punto de rocío, `0x0C` tensión, `0x20` lluvia sí/no, `0x2E` humedad, `0x44` idx0 viento / idx1 racha, `0x45` temperatura, `0x46` UV, `0x5E` dirección, `0x5F` precipitación. No hay cifrado. Los datos llegan repartidos en varios tipos de paquete.
- Precipitación: el Shelly `.25` mostraba 3781; es un acumulado desde el arranque de la estación. **La unidad (mm o 0,1 mm) está sin confirmar**: el script debe decodificar con el factor de la especificación BTHome y se valida contra la app con la primera lluvia.
- Supuesto: `0x44` idx0 = viento medio, idx1 = racha (la racha salió siempre ≥ que el viento). Se confirma con datos reales.
- El colector corre en otra máquina (ver `collect.sh`); llega a la red `192.168.5.x`.

## Enfoques considerados
- A. Componentes BTHome en un Shelly Gen3/Pro (hecho en `.25`): cero código en el dispositivo, pero señal débil y sin agregados.
- B. API de la nube de Shelly: sin tocar dispositivos, pero clave en config, dependencia de internet, límite de peticiones.
- C. **Script en la BLU Gateway `.98`** que decodifica la estación y publica JSON por HTTP. **Elegido**: la pasarela está al lado de la estación (mejor señal) y el script permite guardar la racha máxima de cada tramo, que una lectura puntual perdería. A queda como respaldo temporal hasta validar C.

## Diseño

### 1. Script `meteo.js` en la pasarela (repo `../shelly`, carpeta `192.168.5.98/`)
- `BLE.Scanner.Subscribe` filtrando por la MAC de la estación; decodificador BTHome tomado de `192.168.5.23/motion.js` ampliado con los objetos de la tabla anterior (tipos y factores según la especificación BTHome v2). Respetar que un mismo objeto puede venir repetido (`0x44` idx0/idx1).
- Estado: último valor de cada magnitud con su timestamp, más `rssi` y timestamp del último paquete.
- Agregado de viento en ventana móvil de 600 s: viento medio (media de lecturas idx0) y racha máxima (máximo de idx1), con número de muestras.
- Endpoint `HTTPServer.registerEndpoint("meteo", …)` → `GET http://192.168.5.98/script/<id>/meteo`, JSON del estilo:
  `{"now": <unix>, "rssi": -60, "last_packet_ts": <unix>, "values": {"temperature": {"v": 15.1, "ts": <unix>}, …}, "wind_10min": {"avg": 0.8, "gust_max": 2.1, "n": 64}}`
- Script con arranque automático (`enable: true`). Despliegue por RPC (`Script.Create`/`PutCode`/`SetConfig`/`Start`), con permiso del usuario.
- `DEVICES.md` del repo `shelly`: añadir la pasarela `.98` y el Outdoor Plug `.94` (no catalogado; uso marcado `?` como los demás sin identificar).

### 2. Colector (`collect.py`, `config.toml`)
- Nuevo tipo `shelly_meteo`; dispositivo `meteo1` con `url` del endpoint y un sample por magnitud con `field` (nombre en `values`, o `wind_10min.avg` / `wind_10min.gust_max`), `digits` y `label`:
  temperatura, humedad, rocío, presión, viento, racha, dirección, lluvia (acumulado bruto), luz, uv, batería.
- Ficheros `meteo1-<sample>-YYYY-MM-DD.json` con `intervals[slot] = {iso_time, value}` como `shelly_em`.
- Un valor con `ts` de más de 300 s respecto a `now` del script (o una ventana de viento con `n == 0`) se guarda como error (`mark_error`), no como valor.
- `save_metadata()` y `generate_daily_data.get_expected_device_ids()` tratan `shelly_meteo` igual que `shelly_em` (con samples). `data/metadata.json` se regenera desde `config.toml`.
- Fallo de red/HTTP de la pasarela: se marcan errores en los samples y el resto de dispositivos sigue.
- Una sola fuente (decisión mía): el colector **no** recurre a los sensores BTHome de `.25` si la pasarela falla; esos sensores solo sirven para comparar a mano durante la validación.

### 3. Web (`frontend/`)
- Componente nuevo `MeteoPanel` bajo `EnergyFlowChart`, solo si el `daily-*.json` del día trae datos `meteo1-*`. Recibe `markerTime` (como `EnergyFlowChart`) y dibuja la línea vertical con `chartMarker`.
  - Cabecera: valores en la hora del marcador (o los últimos del día): temperatura, humedad, viento/racha con flecha de dirección, lluvia del día, presión.
  - Gráficas del día (Chart.js, mismo tema): temperatura + punto de rocío (°C); viento medio + racha (km/h, decisión mía: se guarda en m/s y se muestra en km/h) con la dirección indicada; lluvia por tramo en barras (diferencia del acumulado entre tramos; un salto negativo es un reinicio del contador y cuenta como 0).
  - Lluvia del día = suma de esos incrementos.
- `EnergyFlowChart`, panel «Producción»: series de temperatura y luz en ejes secundarios a la derecha, desactivables desde la leyenda. Solo si hay datos meteo ese día.

### 4. Limpieza
- Quitar la prueba temporal de la estación en `.13` y `.70` (`BTHome.DeleteDevice?id=200`).
- Los sensores BTHome de `.25` se mantienen hasta comprobar un día completo de datos del script; luego se pregunta al usuario si se borran.

## Despliegue y permisos
- El usuario autoriza cambiar los Shelly durante la construcción (instalar `meteo.js` en `.98`, limpiar `.13`/`.70`). Las comprobaciones de campo (`0x44` idx0/idx1, frecuencia de cada paquete frente al límite de 300 s) se hacen dentro de la construcción, antes de fijar los `field`/`digits` del colector. Borrar los sensores de `.25` se pregunta igualmente tras un día de datos.
- El colector corre en `hades` (`/home/dave/dev/sungraphs`, cron `*/10` → `collect.sh`), accesible por `ssh hades`. Despliegue: merge con `origin/main` (este checkout va por detrás), push, y `git pull` en hades entre dos ejecuciones del cron. Se verifica en hades que aparecen los `data/meteo1-*.json` y el bundle diario.

## Queda para quien lo construya
- Estilo exacto de las gráficas del bloque Meteo (cuántas, alturas, colores dentro del tema existente) y cómo se pinta la dirección del viento.
- Escalado de los ejes secundarios de luz y temperatura en «Producción».
- Tests: unittest para el tipo `shelly_meteo` del colector (incluido el dato viejo) y el bundle; vitest para el cálculo de lluvia por tramo y del panel.
