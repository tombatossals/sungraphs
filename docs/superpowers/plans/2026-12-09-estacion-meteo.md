# Estación meteorológica — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Muestrear cada 10 min la estación WS90 a través de un script en la BLU Gateway `.98`, guardarla en `data/` como un dispositivo más y mostrarla en la web (bloque Meteo + luz/temperatura sobre «Producción»).

**Architecture:** `meteo.js` (repo `../shelly`) decodifica BTHome de la MAC de la estación en la pasarela y publica JSON por HTTP. `collect.py` añade el tipo `shelly_meteo`, que lee ese JSON y escribe `meteo1-<sample>-FECHA.json` como `shelly_em`. El frontend lee los `meteo1-*` del bundle diario.

**Tech Stack:** Shelly mJS script (fw 1.7.6, Gen2), Python 3.13 + unittest, React 19 + Chart.js (react-chartjs-2) + vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-estacion-meteo-design.md`

## Global Constraints

- MAC de la estación: `08:b9:5f:d1:b7:fe`. Pasarela: `192.168.5.98` (Shelly BLU Gateway, Gen2, fw 1.7.6, sin `BTHome.*`).
- Dato con `ts` de más de **300 s** respecto a `now` del script → error, no valor. Ventana de viento: **600 s**.
- Viento guardado en m/s, mostrado en km/h.
- Lluvia: acumulado bruto en `data/`; incremento negativo entre tramos = reinicio → 0.
- Ningún fallo de la pasarela puede abortar la colecta del resto de dispositivos.
- `bot.py` y `history.json` no cambian.
- No imprimir ni registrar valores de credenciales de `config.toml`.
- Python: `.venv/bin/python -m unittest discover -s tests`. Frontend (en `frontend/`): `npm test`, `npm run lint`, `npm run build`.
- Este checkout va muy por detrás de `origin/main` (el colector de hades empuja datos cada 10 min): `git fetch && git merge origin/main` antes de empujar.

## Review Focus

1. Pasarela caída o script parado (HTTP timeout / 404) → todos los samples `meteo1-*` del tramo con `error`, resto de dispositivos intacto. (Task 2, `test_gateway_down_marks_all_errors`.)
2. Estación callada con la pasarela viva (valores viejos) → `error`, nunca el último valor repetido. (Task 2, `test_stale_value_is_error`.)
3. Día con huecos de datos meteo (tramos con `error` o sin intervalo) → las gráficas muestran hueco, la lluvia del día no cuenta el hueco como lluvia ni como reinicio. (Task 3, `rainIncrements` con `null`.)
4. Reinicio del contador de lluvia a mitad del día → ese tramo cuenta 0, la suma diaria sigue. (Task 3.)
5. Día sin ningún dato meteo (días antiguos) → no aparece el bloque Meteo ni las series extra en «Producción», y la gráfica de producción no cambia. (Tasks 4 y 5.)

---

### Task 1: Script `meteo.js` en la pasarela + comprobación de campo

**Files:**
- Create: `../shelly/192.168.5.98/meteo.js`
- Modify: `../shelly/DEVICES.md` (filas `.94` y `.98`; sección corta de `.98` con el script y su endpoint)

**Interfaces:**
- Produces: `GET http://192.168.5.98/script/<id>/meteo` →
  `{"now": int, "rssi": int|null, "last_packet_ts": int|null, "values": {<campo>: {"v": number, "ts": int}}, "wind_10min": {"avg": number|null, "gust_max": number|null, "n": int}}`
  Campos de `values`: `battery`, `pressure`, `illuminance`, `dew_point`, `voltage`, `rain` (0/1), `humidity`, `wind_speed` (0x44 idx0), `wind_gust` (0x44 idx1), `temperature`, `uv`, `wind_direction`, `precipitation`.
- `<id>` es el id del script que devuelve `Script.Create`; se anota en `DEVICES.md` y lo usa Task 2.

- [ ] **Step 1: Escribir `meteo.js`** partiendo del `BTHomeDecoder` de `../shelly/192.168.5.23/motion.js` (copiar solo decodificador y suscripción BLE; nada de luces). Tabla BTH (BTHome v2): `0x00` pid u8; `0x01` battery u8; `0x04` pressure u24 ×0.01; `0x05` illuminance u24 ×0.01; `0x08` dew_point s16 ×0.01; `0x0C` voltage u16 ×0.001; `0x20` rain u8; `0x2E` humidity u8; `0x44` wind u16 ×0.01 (1.ª aparición en el paquete → `wind_speed`, 2.ª → `wind_gust`); `0x45` temperature s16 ×0.1; `0x46` uv u8 ×0.1; `0x5E` wind_direction u16 ×0.01; `0x5F` precipitation u16 ×0.1; `0xF0` u16, `0xF1` u32, `0xF2` u24 (se decodifican y se ignoran). Ante un id desconocido: `print` del id y abandonar el resto del paquete. Filtrar por MAC en minúsculas. Hora: `Shelly.getComponentStatus("sys").unixtime`. Ventana de viento: array de `[ts, speed|null, gust|null]`, podado a 600 s en cada paquete y en cada petición. Endpoint con `HTTPServer.registerEndpoint("meteo", …)`, `Content-Type: application/json`.

- [ ] **Step 2: Desplegar en `.98`** con RPC: `Script.Create {"name":"meteo"}` → id; `Script.PutCode` (en trozos ≤ 1024 caracteres con `append: true`); `Script.SetConfig {"id":<id>,"config":{"enable":true}}`; `Script.Start`.
  Verificar: `curl -s http://192.168.5.98/rpc/Script.GetStatus?id=<id>` → `"running": true`, sin `errors`.

- [ ] **Step 3: Comprobación de campo (3 min).** Muestrear el endpoint cada 10 s y `Shelly.GetComponents?dynamic_only=true` del `.25` a la vez.
  Esperado: `temperature`, `humidity`, `pressure`, `dew_point`, `wind_direction`, `illuminance` coinciden con los sensores 211/210/207/208/205/200 del `.25`; `wind_gust ≥ wind_speed` en todas las muestras; ningún campo con `now - ts > 300`; `rssi` claramente mejor que −94. Comparar `precipitation` con el sensor 212 del `.25` (3781): anotar en `DEVICES.md` si el script da 378.1 (factor 0.1) o 3781, y qué unidad muestra la app. Si `wind_gust < wind_speed` aparece, intercambiar el orden en el script y repetir.
  Si algún campo llega con más de 300 s de forma habitual, parar y avisar: cambia el límite del spec.

- [ ] **Step 4: Limpiar las pruebas temporales** en `.13` y `.70`: `curl -s http://192.168.5.<ip>/rpc/BTHome.DeleteDevice?id=200`.
  Verificar: `Shelly.GetComponents?dynamic_only=true` → `"total":0` en ambos. (Los sensores del `.25` NO se tocan.)

- [ ] **Step 5: Commit en `../shelly`**

```bash
git -C ../shelly add 192.168.5.98/meteo.js DEVICES.md
git -C ../shelly commit -m "meteo: script en la BLU Gateway .98 que publica la estación WS90 por HTTP"
```

---

### Task 2: Tipo `shelly_meteo` en el colector

**Files:**
- Modify: `collect.py` (junto a `collect_shelly_em`, `save_metadata`, despacho en `main`)
- Modify: `generate_daily_data.py:74`
- Modify: `config.toml` (nuevo `[[devices]]` tras el de `shelly_em`)
- Test: `tests/test_collect_meteo.py` (nuevo), `tests/test_generate_daily_data.py`

**Interfaces:**
- Consumes: JSON del endpoint de Task 1.
- Produces:
  - `SAMPLED_DEVICE_TYPES = ("victron", "shelly_em", "shelly_meteo")` en `generate_daily_data.py`, usado en `get_expected_device_ids`.
  - `class StaleReadingError(Exception)` en `collect.py`.
  - `get_meteo_value(payload: dict, sample: dict, max_age: int = 300) -> float | None` — `sample["field"]` es un campo de `values` o `wind_10min.avg` / `wind_10min.gust_max`; aplica `multiplier`/`digits` como `get_shelly_em_value`; `None` si falta o no es numérico; `StaleReadingError` si `payload["now"] - ts > max_age` o si es de `wind_10min` con `n == 0`.
  - `fetch_meteo_payload(device_config: dict) -> dict` (urlopen a `device_config["url"]`, timeout `http_timeout` por defecto 5).
  - `async collect_shelly_meteo(name: str, device_config: dict, slot: str) -> None` — escribe `meteo1-<sample>-FECHA.json` con `intervals[slot] = {iso_time, value}` o `mark_error`.
  - Ficheros `data/meteo1-<sample>-YYYY-MM-DD.json`; sample ids: `temperatura`, `humedad`, `rocio`, `presion`, `viento`, `racha`, `direccion`, `lluvia`, `luz`, `uv`, `bateria`.

- [ ] **Step 1: Tests que fallan** en `tests/test_collect_meteo.py` (patrón de `tests/test_collect_shelly.py`, `patch("collect.urlopen")` y `patch("collect.get_filepath")` a un `tempfile`):
  - `test_reads_value_field`: payload `now=1000`, `values.temperature={"v":15.123,"ts":990}`, sample `{"field":"temperature","digits":1}` → `15.1`.
  - `test_reads_wind_window`: `wind_10min={"avg":0.84,"gust_max":2.16,"n":60}`, field `wind_10min.gust_max`, digits 1 → `2.2`.
  - `test_stale_value_raises`: `ts=600`, `now=1000` → `StaleReadingError`.
  - `test_empty_wind_window_raises`: `n=0` → `StaleReadingError`.
  - `test_missing_field_returns_none`.
  - `test_stale_value_is_error`: `collect_shelly_meteo` con un campo viejo → ese intervalo tiene `error: True`, `error_type: "StaleReadingError"` y no tiene `value`; los demás samples sí tienen `value`.
  - `test_gateway_down_marks_all_errors`: `urlopen` lanza `TimeoutError` → todos los samples con `error: True`, ninguno con `value`, y la función no lanza.
  - `test_metadata_includes_meteo_samples`: `save_metadata()` con config parcheada incluye `meteo1` con sus `samples` (`id`, `label`).
  - En `tests/test_generate_daily_data.py`: `test_expands_meteo_samples` — metadata con `{"id":"meteo1","type":"shelly_meteo","samples":[{"id":"temperatura"}]}` → `["meteo1-temperatura"]`.

- [ ] **Step 2: Ejecutar y ver que fallan**
  Run: `.venv/bin/python -m unittest tests.test_collect_meteo tests.test_generate_daily_data -v`
  Expected: FAIL (`ImportError` de `get_meteo_value` / aserción de `test_expands_meteo_samples`).

- [ ] **Step 3: Implementar** las funciones de Interfaces; `save_metadata` toma `samples` también para `shelly_meteo`; `main` despacha `elif device_type == "shelly_meteo": await collect_shelly_meteo(...)`; `max_age` sale de `device_config.get("max_age_seconds", 300)`.

- [ ] **Step 4: Ejecutar todos los tests**
  Run: `.venv/bin/python -m unittest discover -s tests`
  Expected: OK.

- [ ] **Step 5: `config.toml`** — dispositivo con los valores confirmados en Task 1 (id del script):

```toml
[[devices]]
id = "meteo1"
type = "shelly_meteo"
label = "Estación meteorológica"
url = "http://192.168.5.98/script/<id>/meteo"
max_age_seconds = 300
```
  Samples (`id` / `label` / `field` / `digits`): `temperatura`/Temperatura/`temperature`/1 · `humedad`/Humedad/`humidity`/0 · `rocio`/Punto de rocío/`dew_point`/1 · `presion`/Presión/`pressure`/1 · `viento`/Viento medio/`wind_10min.avg`/1 · `racha`/Racha máxima/`wind_10min.gust_max`/1 · `direccion`/Dirección del viento/`wind_direction`/0 · `lluvia`/Lluvia acumulada/`precipitation`/1 · `luz`/Luz/`illuminance`/0 · `uv`/UV/`uv`/1 · `bateria`/Batería estación/`battery`/0.
  Verificar contra la pasarela real sin escribir en `data/`: `.venv/bin/python -c "import collect; d=[x for x in collect.config['devices'] if x['id']=='meteo1'][0]; p=collect.fetch_meteo_payload(d); print({s['id']: collect.get_meteo_value(p, s) for s in d['samples']})"` → 11 valores numéricos.

- [ ] **Step 6: Commit**

```bash
git add collect.py generate_daily_data.py config.toml tests/test_collect_meteo.py tests/test_generate_daily_data.py
git commit -m "Colector: estación meteorológica (shelly_meteo) vía script de la BLU Gateway"
```

---

### Task 3: Utilidades meteo del frontend

**Files:**
- Create: `frontend/src/meteo.ts`
- Test: `frontend/src/__tests__/meteo.test.ts`

**Interfaces:**
- Consumes: `DailyData`, `Interval` de `types.ts`; bundle con claves `meteo1-<sample>`.
- Produces:
  - `export const METEO_DEVICE = "meteo1"`
  - `hasMeteo(dailyData: Record<string, DailyData>): boolean` — algún `meteo1-*` con al menos un `value` numérico.
  - `meteoSeries(dailyData, sampleId: string, timestamps: string[]): (number | null)[]` — valores alineados a `timestamps` (null si falta o hay `error`).
  - `meteoTimeline(dailyData): { timestamps: string[]; labels: string[] }` — unión ordenada de los slots de `meteo1-*`, labels `"HH:MM"` desde `iso_time`.
  - `rainIncrements(cumulative: (number | null)[]): (number | null)[]` — `null` donde el valor es `null`; incremento respecto al último valor no nulo anterior; primer valor no nulo → 0; negativo → 0.
  - `dailyRain(cumulative): number` — suma de `rainIncrements`.
  - `msToKmh(v: number): number` (×3.6).
  - `compassPoint(deg: number): string` — 8 rumbos en español: `N, NE, E, SE, S, SO, O, NO`.
  - `meteoSnapshot(dailyData, time: string | null): MeteoSnapshot | null` — valores del slot más cercano a `time` (vía `nearestLabelIndex`), o del último slot con datos si `time` es null. `MeteoSnapshot = { time: string; temperatura, humedad, rocio, presion, viento, racha, direccion, luz, uv: number | null; lluviaHoy: number }` (`lluviaHoy` = `dailyRain` hasta ese slot inclusive).

- [ ] **Step 1: Tests que fallan** (`meteo.test.ts`):
  - `rainIncrements([5, 5.2, 5.2, null, 6, 0.1, 0.3])` → `[0, 0.2, 0, null, 0.8, 0, 0.2]` (con `toBeCloseTo` por elemento).
  - `dailyRain` de lo anterior → `1.2` (aprox.).
  - `rainIncrements([null, null])` → `[null, null]`; `dailyRain([])` → `0`.
  - `compassPoint(0)`→`"N"`, `(44)`→`"NE"`, `(120)`→`"SE"`, `(350)`→`"N"`, `(270)`→`"O"`.
  - `msToKmh(10)` → `36`.
  - `hasMeteo({})` → `false`; con un `meteo1-temperatura` que solo tiene intervalos `error` → `false`.
  - `meteoSnapshot` con tres slots 10:00/10:10/10:20 y `time="10:12"` → `time === "10:10"` y sus valores; con `time=null` → el último slot.

- [ ] **Step 2: Ejecutar y ver que fallan**
  Run: `cd frontend && npx vitest run src/__tests__/meteo.test.ts`
  Expected: FAIL (módulo inexistente).

- [ ] **Step 3: Implementar `meteo.ts`** según Interfaces.

- [ ] **Step 4: Ejecutar**
  Run: `cd frontend && npx vitest run src/__tests__/meteo.test.ts`
  Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/meteo.ts frontend/src/__tests__/meteo.test.ts
git commit -m "Web: utilidades para los datos de la estación meteorológica"
```

---

### Task 4: Bloque `MeteoPanel` sincronizado con el timelapse

**Files:**
- Create: `frontend/src/components/MeteoPanel.tsx`
- Modify: `frontend/src/App.tsx` (render bajo `EnergyFlowChart` si `hasMeteo(dailyData)`, con `markerTime`)
- Test: `frontend/src/__tests__/MeteoPanel.test.tsx`

**Interfaces:**
- Consumes: todo lo de Task 3; `nearestLabelIndex`, `timeMarkerPlugin` de `components/chartMarker.ts`; `createLineChartOptions` de `components/chartTheme.ts`.
- Produces: `export default function MeteoPanel({ dailyData, markerTime }: { dailyData: Record<string, DailyData>; markerTime?: string | null })` — devuelve `null` si `!hasMeteo(dailyData)`.

Contenido: título de sección «Meteo» con el mismo estilo que «Vista global»; cabecera con `meteoSnapshot(dailyData, markerTime)`: temperatura, humedad, viento/racha en km/h con `compassPoint`, lluvia del día (mm), presión (hPa); tres gráficas sobre `meteoTimeline`: temperatura + punto de rocío (Line, °C), viento medio + racha (Line, km/h; la dirección se muestra en el tooltip con `compassPoint`; si se pinta además con flechas, a criterio de quien lo construya), lluvia por tramo (Bar, `rainIncrements`, mm). Las tres reciben `options.plugins.cameraTimeMarker = { index: nearestLabelIndex(labels, markerTime) }` cuando hay `markerTime`. Registrar `BarElement` en `ChartJS.register`.

- [ ] **Step 1: Tests que fallan** (mockear `Line` y `Bar` de `react-chartjs-2` guardando props, como `EnergyFlowChartMarker.test.tsx`):
  - `renders nothing without meteo data`: `render(<MeteoPanel dailyData={{}} />)` → `container.firstChild` null.
  - `header shows values at marker time`: bundle con `meteo1-temperatura` 10:00=14.0, 10:10=15.1 y `markerTime="10:11"` → el texto contiene `15,1` o `15.1` °C (usar el formato que ya usa `format.ts`) .
  - `passes marker index to every chart`: con `markerTime="10:11"` todas las props guardadas tienen `options.plugins.cameraTimeMarker.index === 1`.
  - `wind is shown in km/h`: `meteo1-viento` 10:00 = 10 (m/s) → el dataset de viento tiene `36` en `data[0]`.

- [ ] **Step 2: Ejecutar y ver que fallan** — `cd frontend && npx vitest run src/__tests__/MeteoPanel.test.tsx` → FAIL.

- [ ] **Step 3: Implementar `MeteoPanel.tsx` y el cambio en `App.tsx`.**

- [ ] **Step 4: Ejecutar** — `cd frontend && npm test && npm run lint` → todo PASS, sin errores de lint.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/MeteoPanel.tsx frontend/src/App.tsx frontend/src/__tests__/MeteoPanel.test.tsx
git commit -m "Web: bloque Meteo sincronizado con el timelapse de la cámara"
```

---

### Task 5: Temperatura y luz sobre «Producción»

**Files:**
- Modify: `frontend/src/components/EnergyFlowChart.tsx` (`ChartBlock`, `createOptions`, render de «Producción»)
- Test: `frontend/src/__tests__/EnergyFlowChartMeteo.test.tsx`

**Interfaces:**
- Consumes: `meteoSeries`, `hasMeteo` de Task 3.
- Produces: `ChartBlock` acepta `overlays?: { id: string; label: string; color: string; unit: "°C" | "lux"; axis: "yTemp" | "yLux" }[]`. Solo «Producción» recibe overlays: `meteo1-temperatura` (eje `yTemp`, derecha) y `meteo1-luz` (eje `yLux`, derecha, sin rejilla).

Reglas: los overlays se alinean a los timestamps de producción (`sortedTimestamps`), no amplían el eje X; datasets de overlay sin relleno, línea fina/discontinua; los ejes `yTemp`/`yLux` solo existen si hay overlays; el tooltip formatea por unidad (W/kW para producción, `°C`, `lux`). Sin datos meteo, la gráfica es idéntica a la actual. Ocultar/mostrar desde la leyenda es el comportamiento por defecto de Chart.js.

- [ ] **Step 1: Tests que fallan** (mock de `Line`):
  - `adds temperature and light on secondary axes`: bundle `goodwe1` + `meteo1-temperatura` + `meteo1-luz` en los mismos slots → la gráfica «Producción» tiene datasets con `yAxisID` `"yTemp"` y `"yLux"`, y `options.scales` incluye `yTemp` y `yLux` con `position: "right"`.
  - `overlays do not extend the x axis`: `meteo1-temperatura` con un slot extra a las 23:00 que no está en `goodwe1` → `labels` iguales a los de producción.
  - `no meteo, no overlays`: solo `goodwe1` → ningún dataset con `yAxisID`, `options.scales` sin `yTemp`/`yLux`.
  - `consumption chart has no overlays`: la segunda gráfica no tiene datasets con `yAxisID`.

- [ ] **Step 2: Ejecutar y ver que fallan** — `cd frontend && npx vitest run src/__tests__/EnergyFlowChartMeteo.test.tsx` → FAIL.

- [ ] **Step 3: Implementar.**

- [ ] **Step 4: Ejecutar** — `cd frontend && npm test && npm run lint && npm run build` → PASS y build sin errores.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/components/EnergyFlowChart.tsx frontend/src/__tests__/EnergyFlowChartMeteo.test.tsx
git commit -m "Web: temperatura y luz superpuestas en la gráfica de producción"
```

---

### Task 6: Despliegue en hades y verificación

**Files:** ninguno nuevo (merge y despliegue).

- [ ] **Step 1: Integrar** — `git fetch origin && git merge origin/main` (resolver conflictos solo en ficheros `data/` quedándose con `origin`). Volver a pasar `.venv/bin/python -m unittest discover -s tests` y `cd frontend && npm test` → OK.

- [ ] **Step 2: Empujar justo después de un `:x0`** (el cron de hades empuja a `:x0`; esperar a que aparezca su commit `data: collect` en `origin/main`, luego `git merge origin/main && git push`).

- [ ] **Step 3: Actualizar hades** — `ssh hades 'cd ~/dev/sungraphs && git pull --ff-only'` antes del siguiente `:x0`. Si `--ff-only` falla porque el cron ya empujó, repetir `git pull --rebase` (hades no tiene cambios propios fuera de `data/`).

- [ ] **Step 4: Verificar tras la siguiente ejecución del cron:**
  `ssh hades 'cd ~/dev/sungraphs && ls data/meteo1-*-$(date +%F).json | wc -l && python3 -c "import json,sys; d=json.load(open(\"data/daily-$(date +%F).json\")); print(sorted(k for k in d[\"devices\"] if k.startswith(\"meteo1-\")))"'`
  Expected: `11` ficheros y las 11 claves `meteo1-*` en el bundle; el último intervalo de `meteo1-temperatura` con `value` y sin `error`. Abrir la web servida desde hades y ver el bloque Meteo y las series en «Producción».

- [ ] **Step 5: Pendiente para mañana** (no es parte de esta ejecución): tras un día completo con datos, preguntar al usuario si se borran los sensores BTHome del `.25`; con la primera lluvia, confirmar la unidad de `precipitation` contra la app.
