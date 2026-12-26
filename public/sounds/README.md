# Samples de audio (opcionales)

SututuLab funciona sin ningún archivo de acá: todo se sintetiza en tiempo real.
Si dejás grabaciones reales en `public/sounds/<vehicleId>/`, el motor de audio las
usa en **modo híbrido** (samples + síntesis). Lo que falte se completa con síntesis,
así que podés cargar solo algunos archivos.

## Carpetas (una por auto)

```
public/sounds/
  sututu-gt/        Sututu GT  (turbo sin blow-off  → turbo_surge_sututu)
  rally-psshh/      Rally Psshh (turbo + BOV        → bov_pssh)
  v8-blower/        V8 Blower  (V8 supercargado)
  compacto-16/      Compacto 1.6 (I4 atmosférico)
  inline-six/       Seis en Línea (I6 atmosférico)
  dogbox-sprint/    Dogbox Sprint
```

El `vehicleId` es el `id` del auto en `src/vehicles/catalog.ts`.

## Archivos reconocidos

Extensiones: `.wav`, `.ogg` o `.mp3`. Cada nombre admite variantes `_2`, `_3`, `_4`
(se elige una al azar en los one-shots), p. ej. `bov_pssh.wav`, `bov_pssh_2.wav`.

### Loops (grabar a rpm estables, empalme sin clic)

| Archivo | Qué es | rpm base por defecto |
|---|---|---|
| `idle` | Ralentí | `idleRpm` del auto |
| `low_rpm` | Banda baja con carga | 30 % de la zona roja |
| `mid_rpm` | Banda media con carga | 55 % de la zona roja |
| `high_rpm` | Banda alta con carga | 85 % de la zona roja |
| `off_throttle` | Motor sin carga / retención (pie levantado) | 55 % de la zona roja |
| `starter_crank` | Burro girando el motor (loop, suena mientras se mantiene START) | — |

Las bandas se mezclan por **crossfade de potencia constante** según rpm, y el pitch
se ajusta con `playbackRate = rpm / baseRpm`. La carga (acelerador) hace crossfade entre
las bandas con carga y `off_throttle`.

### One-shots

| Archivo | Cuándo suena |
|---|---|
| `ignition_catch` | El motor "prende" tras el burro (arranque + flare) |
| `bov_pssh` | Blow-off al levantar el pie con presión de turbo |
| `turbo_surge_sututu` | Compressor surge (turbo sin válvula) |
| `gear_clack` | Cambio de marcha exitoso |
| `gear_grind` | Raspada por no pisar el embrague |
| `clutch_dump` | Golpe de embrague |
| `exhaust_pop` | Pops/crackle de escape al levantar |

## `meta.json` (opcional)

Si grabaste los loops a otras rpm que las de la tabla, indicalas; también podés
nivelar volúmenes relativos:

```json
{
  "baseRpm": { "idle": 850, "low_rpm": 2200, "mid_rpm": 3800, "high_rpm": 5800, "off_throttle": 3800 },
  "gain": { "idle": 1.0, "high_rpm": 0.8, "bov_pssh": 1.2 }
}
```

## `manifest.json` (opcional)

Por defecto el cargador prueba los nombres de la tabla con cada extensión y variante
(las respuestas 404 son silenciosas). Para evitar esas sondas listá los archivos:

```json
{ "files": ["idle.wav", "mid_rpm.wav", "high_rpm.wav", "bov_pssh.wav"] }
```

## Mezcla híbrida

El panel de debug (`F2`) tiene el control **sampleBlend** (0 = solo síntesis,
1 = solo samples; por defecto 0.85 cuando hay loops cargados). El silbido del turbo,
el whine del supercargador, el surge, el burro y el flare de arranque se siguen
generando proceduralmente aunque haya samples, salvo que aportes el one-shot
equivalente.

## Consejos de grabación

- Mono o estéreo, 44.1/48 kHz, 2–6 s por loop, con fundido cruzado interno para el empalme.
- Loops sin reverb de sala; la perspectiva cabina/exterior se aplica en la app.
- Normalizá cada archivo a ~ -6 dBFS y ajustá diferencias con `meta.json`.
