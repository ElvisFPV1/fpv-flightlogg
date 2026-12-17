# ArduPilot-støtte (.bin) – implementeringsplan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Åpne ArduPilot DataFlash `.bin` og få samme flyrute, avspilling, grafer, tidslinje og eksport som for BF/INAV.

**Architecture:** Ny dekoder (`src/parser/ardupilot/`) gjør `.bin` om til kolonner per meldingstype (skalert til fysiske enheter, tid i µs). En egen builder (`src/model/ardupilotFlight.ts`) lager den eksisterende `Flight`-modellen, så alt nedstrøms er uendret. Workeren velger leser ut fra filinnhold.

**Tech Stack:** TypeScript, Vitest, Web Worker. Dekoderen portes fra JsDataflashParser (github.com/Williangalvani/JsDataflashParser, GPL-3.0, brukt av UAV Log Viewer). Modusnavn fra UAV Log Viewer `src/tools/parsers/modeMaps.js` (GPL-3.0). EV/ERR-koder fra ArduPilot `libraries/AP_Logger/AP_Logger.h`.

**Spec:** `docs/superpowers/specs/2026-12-17-ardupilot-design.md`

**Arbeidsmiljø:** `app/` på Drive har ikke git og ikke node_modules. Jobb i en klone av github.com/ElvisFPV1/fpv-flightlogg i skyarbeidsområdet (`npm ci`), med `testlogger/` stagede ved siden av (`../testlogger/` relativt til repoet, slik testene forventer). «Commit»-steg = git commit i klonen. Siste oppgave kopierer endrede filer tilbake til `app/` på Drive og pusher.

## Global Constraints
- Alt kjører lokalt i nettleseren, i parse-workeren. Ingen nettverkskall.
- Lisens GPL-3.0-or-later; portet kode får kildehenvisning øverst i fila (som i `parser/parser.ts`).
- Enheter tas fra FMTU/MULT når de finnes. Uten FMTU (gamle logger) brukes bare den eksplisitte legacy-tabellen i Task 1; alt annet regnes som allerede i fysiske enheter. Ikke gjett.
- UI-tekst på norsk.
- `Flight`-feltene og serie-nøklene UI-et leser må fylles med samme navn og enheter som BF/INAV: `throttle` (%), `vbat` (V), `current` (A), `mah` (mAh), `rssi` (%), `baroAlt` (m, relativ til start), `gpsSpeed`/`gpsAltRel`/`gpsAltMsl`/`gpsSats`/`gpsDist`, `roll`/`pitch` (°), `attitude.yaw` (° fra nord).

## Viktig funn (påvirker designet)
Testloggen `log171.bin` (ArduCopter V3.3-dev, SITL ved Canberra, fra github.com/dronekit/dronekit-la-testdata) er et **gammelt format**: `TimeMS` i stedet for `TimeUS`, `CURR` (Volt/Curr i centi-enheter) i stedet for `BAT`, ingen FMTU, og `EV`/`MSG`/`PARM` uten tidsstempel. Moderne logger (4.x) har `TimeUS`, `BAT`, `FMTU`, `ORGN`. Vi må støtte begge. Moderne format testes med en syntetisk fil laget av en liten DataFlash-skriver i testene, til Sigve har en ekte 4.x-logg.

## Review Focus
1. Melding uten tidsfelt (EV, MSG, MODE i gamle logger): får tiden til siste tidsstemplede melding før den i fila, ikke 0. → test i Task 1.
2. Logg som er kuttet midt i en melding eller har søppelbytes: dekoderen hopper fram til neste `A3 95` og teller ødelagte bytes, krasjer ikke. → test i Task 1.
3. Logg uten GPS-fix (Status < 3 eller Lat=Lng=0 hele veien): ingen rute, tydelig `gpsMessage`, resten vises. → test i Task 3.
4. Arm uten disarm (log171): flyturen går til slutten av loggen. Logg uten arm i det hele tatt: hele loggen som én flytur. → test i Task 2.
5. Flere GPS-instanser (GPS[0]/GPS[1], felt `I` eller meldingen `GPS2`): bare instans 0 brukes. → test i Task 1/3.

---

### Task 1: DataFlash-dekoder

**Files:**
- Create: `src/parser/ardupilot/dataflash.ts`
- Create: `tests/helpers/dfwriter.ts`
- Create: `tests/ardupilot.test.ts`
- Copy: `/tmp/dlt/log171.bin` → `testlogger/ardupilot-copter-3.3_sitl_log171.bin` (på Drive, via device_commit_files; oppdater `testlogger/README.md` med kilde)

**Interfaces:**
- Produces:
  ```ts
  export function isDataflash(data: Uint8Array): boolean; // data[0..2] = A3 95 80 (FMT)
  export interface DfMessages {
    name: string;
    fields: string[];
    count: number;
    timeUs: Float64Array;            // fra TimeUS, eller TimeMS*1000, eller arvet (se Review Focus 1)
    num: Record<string, Float64Array>; // numeriske felt, skalert til fysiske enheter
    str: Record<string, string[]>;     // n/N/Z/a-felt
    instance?: Uint8Array;           // verdien av feltet 'I' når FMTU sier det er instansfelt, ellers mangler
  }
  export interface DfLog {
    messages: Record<string, DfMessages>;
    stats: { totalBytes: number; corruptBytes: number; truncated: boolean };
  }
  export function decodeDataflash(data: Uint8Array): DfLog;
  export class DataflashError extends Error {}
  ```
  `tests/helpers/dfwriter.ts`: `class DfWriter { fmt(type, name, format, fields: string[]); fmtu(type, units, mults); msg(type, values: (number|string)[]); bytes(): Uint8Array }` – skriver ekte DataFlash-binær (little-endian, header A3 95, FMT = type 128 med lengde 89).

- [ ] **Step 1: Skriv feilende tester** i `tests/ardupilot.test.ts`, `describe('dataflash')`:
  - `isDataflash` er sann for log171, usann for `inav-3.0.1_gps_berlin_LOG00004.TXT`.
  - log171: `messages.GPS.count === 1199`, `messages.ATT.count === 2383`, `messages.MSG.str.Message[0] === 'APM:Copter V3.3-dev (ae3192b8)'`; GPS `Lat` første verdi ≈ -35.3640332 (6 des.), `Lng` ≈ 149.1647457; `CURR.Volt[0]` ≈ 16.54 og `CURR.Curr[0]` ≈ 0.55 (legacy-skalering); `ATT.timeUs[0] === 11478000`; EV-meldinger har `timeUs > 0` og ikke-avtagende.
  - Syntetisk 4.x-fil (DfWriter): FMT for `GPS` med format `QBBIHBcLLeffffB` og felt `TimeUS,I,Status,GMS,GWk,NSats,HDop,Lat,Lng,Alt,Spd,GCrs,VZ,Yaw,U` (ArduPilot 4.5), FMTU med enheter/multiplikatorer og instansfelt `I`, én melding → `Lat` skalert med 1e-7, `Alt` med 0.01, `instance[0] === 0`.
  - Avkuttet: log171 kuttet ved byte 1 000 003 → ingen exception, `stats.truncated === true`. Log171 med 64 søppelbytes satt inn ved offset 500 000 → `stats.corruptBytes >= 64` og `GPS.count >= 1190`.
- [ ] **Step 2: Kjør** `npx vitest run tests/ardupilot.test.ts` → FAIL (modul finnes ikke).
- [ ] **Step 3: Implementer `decodeDataflash`.** Port typetabellen fra JsDataflashParser (`b B h H i I f d n N Z c C e E L M q Q a`; `c/C/e/E` ×0.01, `L` ×1e-7, `M` = flight mode uint8). FMTU+MULT: multiplikator-tegn → verdi fra MULT-meldingene; bruk den når FMTU finnes, ellers typeskaleringen. Legacy-tabell når FMTU mangler: `CURR.Volt` ×0.01, `CURR.Curr` ×0.01, `CURR.Vcc` ×0.001. To pass: først telle meldinger per type (for å allokere `Float64Array`), så fylle. Ukjent type/feil header → hopp én byte og tell `corruptBytes`.
- [ ] **Step 4: Kjør testene** → PASS. Kjør også `npm test` → de 22 gamle testene er fortsatt grønne.
- [ ] **Step 5: Commit** `feat(ardupilot): DataFlash-dekoder`.

### Task 2: Firmware, modusnavn og oppdeling i flyturer

**Files:**
- Create: `src/parser/ardupilot/meta.ts`
- Modify: `src/parser/parser.ts` (`FirmwareType` får `'ardupilot'`; `LogIndexEntry` får valgfrie `tStartUs?: number; tEndUs?: number; vehicle?: ApVehicle`)
- Modify: `src/ui/format.ts` (`FW_NAMES.ardupilot = 'ArduPilot'`)
- Test: `tests/ardupilot.test.ts`

**Interfaces:**
- Consumes: `DfLog` (Task 1).
- Produces:
  ```ts
  export type ApVehicle = 'copter' | 'plane' | 'rover' | 'heli' | 'sub' | 'unknown';
  export function apFirmware(log: DfLog): { vehicle: ApVehicle; version: string; revision: string; frame: string | null };
  export function modeName(vehicle: ApVehicle, modeNum: number): string;
  export const EV: { ARMED: 10; DISARMED: 11; AUTO_ARMED: 15; LAND_COMPLETE: 18; SET_HOME: 25; NOT_LANDED: 28 };
  export const FAILSAFE_SUBSYS: Record<number, string>; // 5 Radio, 6 Batteri, 7 GPS, 8 GCS, 9 Fence, 17 EKF/INAV, 20 ADSB, 23 Terreng, 26 Sensorer, 27 Lekkasje, 29 Vibrasjon, 31 Dead reckoning
  export function indexArdupilot(log: DfLog, totalBytes: number): LogIndexEntry[];
  ```
- [ ] **Step 1: Feilende tester:** log171 → `apFirmware` = `{ vehicle: 'copter', version: '3.3.0', revision: 'APM:Copter V3.3-dev (ae3192b8)', frame: 'QUAD' }`; `modeName('copter', 5) === 'LOITER'`, `modeName('plane', 11) === 'RTL'`, ukjent tall → `'Modus 99'`. `indexArdupilot(log171)` gir 1 oppføring (arm ved EV 10, ingen disarm → `tEndUs` = siste tid i loggen), `firmwareType 'ardupilot'`, `hasGpsFields true`. Syntetisk logg med to arm/disarm-par → 2 oppføringer; syntetisk uten EV 10 → 1 oppføring som dekker hele loggen.
- [ ] **Step 2: Kjør** → FAIL.
- [ ] **Step 3: Implementer.** Versjon fra første `MSG` som matcher `/^(?:APM:|Ardu)(Copter|Plane|Rover|Sub|Heli)\S*\s+V(\d+)\.(\d+)(?:\.(\d+))?/` (manglende patch → `.0`); `Frame: X` fra MSG. Kopier modus-tabellene for copter/plane/rover/sub fra UAV Log Viewer `modeMaps.js`. Flytur = [ARMED, neste DISARMED], med 2 s margin før arm og etter disarm, klippet til loggens tid. `craftName` = `frame ?? ''`. `start/end/bytes` settes til 0/0/totalBytes (ikke brukt for ArduPilot).
- [ ] **Step 4: Kjør** → PASS, `npm test` grønt.
- [ ] **Step 5: Commit** `feat(ardupilot): firmware, modusnavn og flyturer`.

### Task 3: Bygg `Flight` fra ArduPilot

**Files:**
- Create: `src/model/ardupilotFlight.ts`
- Modify: `src/model/flight.ts` (eksporter `buildSummary` og en ny `gpsSeries(gps: GpsTrack): Series[]` som flytter de fem GPS-seriene ut av `buildFlight`; )
- Test: `tests/ardupilot.test.ts`

**Interfaces:**
- Consumes: `DfLog`, `LogIndexEntry` med `tStartUs/tEndUs/vehicle`, `apFirmware`, `modeName`, `EV`, `FAILSAFE_SUBSYS`, `interpAt`, `haversine`.
- Produces: `export function buildArdupilotFlight(log: DfLog, entry: LogIndexEntry, fileName: string): Flight`.

Avbildning (alt avgrenset til [tStartUs, tEndUs], tid i s fra `tStartUs`):
| Flight | Kilde |
|---|---|
| `time` (hovedbase) | `ATT.timeUs` |
| `attitude` roll/pitch/yaw, `source 'logged'` | `ATT.Roll/Pitch/Yaw` (°; pitch nese opp positiv, som BF) |
| `gps` | `GPS` instans 0 med `Status >= 3`: Lat, Lng, `Alt` (moh.), `Spd` (m/s), `GCrs`, `NSats` |
| `home` | `ORGN` med `Type == 0` (4.x); finnes ikke (gamle logger) → første GPS med Status ≥ 3 ved/etter arm |
| `altRel` | GPS Alt − home.altMsl |
| `baroAlt` | `CTUN.BAlt` / `CTUN.BarAlt` hvis finnes, ellers `BARO.Alt` (instans 0), minus første verdi |
| `vbat`, `current`, `mah` | `BAT` (instans 0): Volt, Curr, CurrTot; gamle logger: `CURR` Volt, Curr, CurrTot |
| `throttle` (%) | `CTUN.ThO`×100 (4.x, 0–1), ellers `CTUN.ThrOut`/10 (gammel, 0–1000), ellers RCOU Ch3 (1000–2000 → 0–100) |
| motorer (`motor0..3`, gruppe `motors`) | `RCOU.C1..C4` / `Ch1..Ch4` (µs) |
| `rssi` (%) | `RSSI.RXRSSI`×100; `link`-gruppe også `RXLQ` hvis finnes |
| `craftKind` | `'plane'` når vehicle = plane, ellers `'quad'` |
| events | EV 10 → arm, 11 → disarm, MODE → `mode` (label = modusnavn; `rescue` for RTL/SMART_RTL/QRTL), ERR med subsys i `FAILSAFE_SUBSYS` og ECode≠0 → failsafe «Failsafe: Radio», ECode 0 → failsafe-end, slutt → end |
| `headers` | `PARM` som `{navn: verdi}` (brukes av sammendrag for celler hvis relevant) |
| `raw` | `{ main: { names: ['time'], stride: 1, count: 0, values: new Int32Array(0), time: new Float64Array(0) }, gps: null }` |
| `stats` | `{ corruptFrames: corruptBytes, validMainFrames: ATT-antall, desyncFrames: 0, totalBytes, truncated, corruptAt: [] }` |
Alle serier som ikke er på hovedbasen resamples til `time` med `interpAt`. Manglende kilde → serien utelates (ingen nuller).

- [ ] **Step 1: Feilende tester** (log171, flytur 0): `firmwareType 'ardupilot'`, `craftKind 'quad'`, `attitude.source 'logged'`; `gps.count > 1000`; alle punkter innen 0,05° av (-35.364, 149.165); home = første gyldige fix etter arm: `home.lat ≈ -35.3623738`, `home.lon ≈ 149.1658453`, `home.altMsl ≈ 590.82` (lest ut med pymavlink); `summary.maxAltRel` mellom 9 og 13 m (pymavlink gir 10.9); `vbat` første verdi ≈ 16.5; events inneholder `arm` og minst én `mode` med label `'LOITER'`; `time` stiger monotont. Syntetisk logg der alle GPS har `Status 1` → `gps === null` og `gpsMessage` nevner fix. Syntetisk logg med GPS instans 0 og 1 på ulike steder → sporet følger instans 0.
- [ ] **Step 2: Kjør** → FAIL.
- [ ] **Step 3: Implementer** etter tabellen. Gjenbruk `buildSummary` og `gpsSeries` fra `flight.ts`.
- [ ] **Step 4: Kjør** → PASS; `npm test` grønt (BF/INAV-tester uendret etter refaktoreringen).
- [ ] **Step 5: Commit** `feat(ardupilot): bygg Flight fra .bin`.

### Task 4: Koble inn i appen

**Files:**
- Modify: `src/worker/parse.worker.ts`
- Modify: `src/App.tsx` (startsidetekst og tom-GPS-hjelp nevner ArduPilot; filvelger `accept` får `.bin`)
- Modify: eksport-UI der rådata-CSV tilbys (finn kallet til `rawCsv` i `src/export/formats.ts` og knappen i `src/ui/`): skjul rådata-valget når `firmwareType === 'ardupilot'`
- Modify: `package.json` description, `README.md`
- Test: `tests/ardupilot.test.ts` (worker-logikken testes via en ren funksjon)

**Interfaces:**
- Produces: i workeren `openFile(name: string, data: Uint8Array): { entries: LogIndexEntry[]; kind: 'blackbox' | 'csv' | 'ardupilot' }` og `parseEntry(index): Flight`, eksportert fra `src/worker/dispatch.ts` (ny fil, ren logikk; workeren blir et tynt skall).
- [ ] **Step 1: Feilende test:** `openFile('log171.bin', data).kind === 'ardupilot'` og `parseEntry(0).gps!.count > 1000`; `openFile` på BF-testlogg gir `'blackbox'` som før; en fil med bare nuller gir feilmeldingen som nå også nevner ArduPilot `.bin`.
- [ ] **Step 2: Kjør** → FAIL.
- [ ] **Step 3: Implementer.** Gjenkjenning på innhold (`isDataflash`) før blackbox-søk, uavhengig av filendelse. Dekodet `DfLog` holdes i workeren mellom `open` og `parse`.
- [ ] **Step 4: Kjør** `npm test` og `npm run build` → grønt. Start `npm run dev`, åpne log171 i nettleseren (Claude in Chrome): flytur listes som «ArduPilot 3.3.0 · QUAD», rute over Canberra, avspilling, grafer, modus-hendelser på tidslinja, GPX-eksport. Ta skjermbilde.
- [ ] **Step 5: Commit** `feat(ardupilot): åpne .bin i appen`.

### Task 5: Leveranse
- [ ] Kopier endrede/nye filer tilbake til `app/` på Drive (device_commit_files), inkl. `docs/`.
- [ ] Push til `main` (Sigve godkjenner push først); verifiser at GitHub Actions publiserer og at log171 åpner på https://elvisfpv1.github.io/fpv-flightlogg/.
- [ ] Oppdater `claude/status.md` i prosjektet: ArduPilot `.bin` støttet, testlogg, kjente hull (`.tlog`, misjoner, ekte 4.x-logg mangler).
