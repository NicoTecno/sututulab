# SututuLab

Simulador lúdico de conducción manual y acústica vehicular. Banco de pruebas con llave de encendido, tacómetro, velocímetro, boost, pedales y grilla de cambios H, con un **motor de audio híbrido en tiempo real (Web Audio API)**: síntesis procedural por orden de encendido + samples reales opcionales. Sin archivos de audio funciona igual: todo se sintetiza.

```powershell
npm install
npm run dev        # http://127.0.0.1:5173
npm test           # simulación (vitest)
npm run build      # typecheck + build de producción
```

## Controles

| Control | Acción |
|---|---|
| `W` / `S` | Acelerador / freno |
| `Espacio` | Embrague (solo autos con pedal). Con `Shift` el pedal se suelta lento (modulación) |
| Mouse en la grilla | Arrastrar la perilla por la H, o clic en un casillero |
| `I` | Llave: OFF ⇄ ON (contacto) |
| `E` / `Enter` (mantener) | START: acciona el burro; al soltar la llave vuelve a ON |
| `0-6`, `R` | Cambio directo por teclado (misma lógica de bloqueo) |
| `M` | Mute · `F2` o `` ` `` panel de debug |

Los pedales de la UI y el botón START del tambor de llave también se mantienen con el mouse.

## Encendido

La app arranca con la llave en **OFF** (motor muerto, sin testigos).

1. **ON** (`I`): se encienden BAT / ACEITE / CHECK y la bomba de combustible zumba ~1,5 s. Motor a 0 rpm.
2. **START** (mantener `E`): el burro gira el motor a ~250–350 rpm con el "chug" de compresión; tras ~0,6–1,2 s (según el auto) el motor prende, pega un flare a ~1400 rpm y cae a ralentí. Al soltar, la llave vuelve a ON.
3. Con **marcha puesta y sin embrague** START hace avanzar el auto a tirones y el motor **no** prende: pisá el embrague (`Espacio`) o ponele punto muerto.
4. Si el motor se **cala**, las rpm caen a 0, la llave vuelve a ON con los testigos encendidos y hay que ir a START de nuevo.

## Cosas para probar

- **Sututu GT** (turbo sin válvula): acelerá a fondo en 2ª–3ª y soltá `W` → *compressor surge* ("sututu"), cuyo ritmo baja mientras se disipa la presión.
- **Rally Psshh** (BOV atmosférico): igual, pero suelta un "psshh"; también en vacío con embrague pisado. Muchos pops al levantar.
- **V8 Blower**: whine del supercargador proporcional a las rpm, ralentí irregular.
- **Compacto 1.6**: práctica de punto de embrague; se cala con freno + marcha acoplada.
- **Dogbox Sprint**: sin pedal; cambios instantáneos con corte de encendido y whine de engranajes.
- Cambiá de auto: cada uno arranca con la llave en OFF y su propio tiempo de arranque (`crankTimeS`) y sonido de ralentí. El **Seis en Línea** es un I6 atmosférico muy liso.
- Meter una marcha sin embrague → raspa (sonido + perilla roja + mensaje) y la palanca rebota sin trabarte.
- Soltar `Espacio` de golpe con rpm altas → golpe de embrague / patinaje de neumáticos.

## Arquitectura

```
src/
  vehicles/    types.ts (VehicleConfig) · catalog.ts (autos declarativos) · firing.ts (patrones de encendido I4/I6/V8/boxer)
  simulation/  vehicleSim.ts (motor, embrague, caja, tracción, boost, pops) · input.ts · math.ts · types.ts
  audio/       audioEngine.ts (grafo maestro, buses, perspectiva) · dsp.ts · layer.ts (interfaz AudioLayer)
    layers/    engineLayer · inductionLayer · exhaustLayer · mechanicsLayer · roadLayer · sampleEngineLayer
    sampleBank.ts · tuning.ts
  components/  cockpit · keySwitch · gauge · shiftGrid · pedals · vehicleSelector · audioControls · debugPanel
  main.ts      bucle: input → simulación (paso fijo 240 Hz) → eventos → audio + UI
```

La simulación no toca DOM ni audio: emite `SimState` + `SimEvent`s (`blowOff`, `surgeStart`, `pop`, `gearGrind`, `clutchDump`…). Las capas de audio los consumen, así que se pueden testear en Node (simulación) o renderizar offline (`AudioEngine` acepta cualquier `BaseAudioContext`).

### Agregar un auto

Añadí un objeto `VehicleConfig` en `src/vehicles/catalog.ts` (relaciones, rpm, inercia, inducción, `dumpValve`, pops, perfil de sonido). No hay casos especiales por nombre.

### Audio híbrido: samples reales + síntesis

`sampleEngineLayer` reproduce loops por bandas de rpm (`idle`, `low_rpm`, `mid_rpm`, `high_rpm`, `off_throttle`, `starter_crank`) con crossfade de potencia constante por rpm/carga y `playbackRate = rpm / baseRpm`; los one-shots (`ignition_catch`, `bov_pssh`, `turbo_surge_sututu`, `gear_clack`, `gear_grind`, `clutch_dump`, `exhaust_pop`) se disparan por eventos de la simulación. Los archivos se buscan en:

```
public/sounds/<vehicleId>/idle.wav   mid_rpm.wav   bov_pssh.wav   ...   (+ meta.json / manifest.json opcionales)
```

con `vehicleId` ∈ `sututu-gt`, `rally-psshh`, `v8-blower`, `compacto-16`, `inline-six`, `dogbox-sprint`. Nombres exactos, variantes y formato de `meta.json` en [`public/sounds/README.md`](public/sounds/README.md).

Si no hay archivos (o faltan algunos), el **fallback procedural** cubre todo: el motor sintético construye su onda a partir del **orden de encendido** del auto (pulsos uniformes en I4/I6, desparejos en boxer y V8 cross-plane, ver `vehicles/firing.ts`), con ruido de admisión y modulación FM. El control `sampleBlend` del panel de debug (F2) mezcla samples vs. síntesis.

Siempre procedural, aun con samples (salvo que aportes el one-shot/loop equivalente, como `starter_crank` o `turbo_surge_sututu`): silbido de turbina (proporcional a boost/velocidad de turbina), whine de supercargador, *surge* (cada pulso modula amplitud **y** frecuencia de un pasa-banda, con pulsos más espaciados al bajar el boost), burro y flare de arranque sincronizados con la llave.

> No hay síntesis granular: el pitch se resuelve con `playbackRate` + crossfade entre bandas.

## Modelo (resumen)

- **Motor**: torque = curva(rpm) · combustible · (1 + k·boost) − fricción − freno motor; control de ralentí PI; limitador por corte.
- **Embrague**: capacidad variable con punto de mordida. Se resuelve acoplado vs. patinando; al cerrar el patinaje se conserva el momento angular (tirón). Calado si rpm < umbral sostenido. Anti-calado opcional en debug.
- **Turbo**: spool con lag; al cerrar el acelerador con presión → blow-off (atmosférico/recirculación) o surge si no hay válvula. **Supercargador**: boost ∝ rpm, bypass.
- **Audio**: pulsos de combustión a `rpm/60·cilindros/2` → saturación asimétrica → paso-bajo según carga → resonadores de escape → delay con feedback; silbido de turbina por spool; flutter = diente de sierra → WaveShaper de pulso que modula amplitud y pitch.
