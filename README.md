# FPV Flightlogg

Nettapp som analyserer blackbox-logger fra FPV-droner med **Betaflight** og **INAV**, og DataFlash-logger (.bin) og telemetrilogger (.tlog) fra **ArduPilot**. Flyruta vises i et 3D-kart med avspilling, og du får grafer og eksport. Alt kjører lokalt i nettleseren, og loggfiler lastes aldri opp noe sted.

**Åpne appen:** <https://elvisfpv1.github.io/fpv-flightlogg/>

## Kom i gang

Krever Node.js 20 eller nyere.

```bash
npm install
npm run dev        # åpner på http://localhost:5173
```

Andre kommandoer:

```bash
npm test           # parser- og eksporttester mot loggene i ../testlogger
npm run build      # produksjonsbygg i dist/ (statiske filer)
npm run preview    # server dist/ lokalt
```

**3D-terreng og 3D-bygg:** Lag et gratis token på <https://ion.cesium.com> og lim det inn under **Innstillinger**. Uten token vises ruta over en flat jordklode, med flyfoto fra Esri, topokart fra Kartverket eller OpenStreetMap. Med token kan du også slå på Bing-flyfoto, terreng og 3D-bygg (enkle bygg fra OpenStreetMap, eller fotorealistisk 3D fra Google der det finnes).

## Funksjoner

**Innlesing**
- Dra og slipp eller åpne `.bbl`, `.bfl` eller `.txt`. CSV fra Blackbox Explorer støttes også (beta).
- Firmware og versjon gjenkjennes automatisk fra headeren.
- Filer med flere flyturer viser en liste du kan velge fra.
- Parseren leser I-, P-, G- (GPS), H- (GPS-hjem), S- (slow) og E-frames (events). Den kjører i en Web Worker.
- Flymodus, failsafe-fase og hendelser tolkes med riktig bittabell for firmwareversjonen (Betaflight 4.0–4.5, 2025.12 og 2026.6, INAV 2.6–9.1, ArduPilot). Tabellene er hentet fra kildekoden til hver versjon.
- Ødelagte frames hoppes over og telles. Hvis loggen ender i søppel (for eksempel full flash), kuttes halen automatisk og du får en advarsel.

**3D-kart (CesiumJS)**
- Flyruta vises som en 3D-linje, fargekodet etter fart, høyde, gass, batterispenning, strøm, RSSI eller satellitter. Skyggen av ruta vises på bakken, og du kan slå på en gjennomsiktig vegg ned til bakken (under «Visning»).
- Linja er en glatt kurve som går gjennom alle målte GPS-punkter. INAV-høyder (hele meter) glattes i kartet. Tall og eksport bruker alltid de rå punktene.
- En modell av dronen eller flyet spilles av langs ruta. INAV og ArduPilot logger fartøystypen. Er den feil, velger du Drone eller Fly under «Visning», og valget huskes for det fartøyet. Den orienteres etter roll, pitch og heading.
- Fire kameraer: fritt, følgekamera, ovenfra og FPV (med justerbar kameravinkel).
- Hjem, arm/disarm, failsafe og GPS-rescue/RTH er markert på ruta.
- Høyden kan hentes fra GPS over hjem, barometer eller rå GPS-høyde (moh.). Du kan justere den manuelt, eller trykke «Mot terreng».
- Klikk på ruta for å hoppe til det punktet.
- Kartknapper nede til høyre: zoom inn/ut, roter og vipp vinkelen, og kompass (nord opp). Hold inne en knapp for å fortsette. Fungerer også i Følg og Ovenfra, også under avspilling, og du kan dra og bruke musehjulet der.
- Lagvelger oppe til høyre: bakgrunnskart, stedsnavn og veier oppå flyfoto, 3D-terreng og 3D-bygg.
- Posisjonen vises i klartekst (desimalgrader) med knapper for å kopiere punktet eller hele sporet (CSV med latitude, longitude, altitude_m, time_s).

**Analyse**
- Sammendrag: flytid, distanse, maks- og snittfart, maks høyde, maks avstand, mAh, laveste spenning (også per celle), maks strøm og satellitter.
- Grafer (uPlot) for høyde, fart, gass, spenning/strøm, RSSI, GPS, attitude, gyro, setpoint, PID, motorer, motor-RPM (Betaflight 4.5+) og RC.
- Forbruk per km, energi (Wh), snittstrøm og tid i hver flymodus.
- Når du zoomer i en graf, hentes alle målepunkter for utsnittet, og alle grafene viser samme tidsrom. Utsnittet følger avspillingen.
- **Analyse** (fanen ved siden av Grafer): step response per akse, gyrostøy som spektrum og etter gass, motorbalanse og forbruk etter fart. Gyrostøy krever minst 200 målinger i sekundet. Ufiltrert gyro vises når den er logget (Betaflight 4.5+, INAV med gyro raw).
- **Verdt å se på**: failsafe, lav cellespenning, svak link, få satellitter, logg som slutter i lufta og skjev motorbelastning, med hopp til tidspunktet.
- Rekordene i sammendraget kan klikkes, så hopper avspillingen dit.
- **Video ved siden av kartet**: legg til DVR- eller GoPro-opptaket, finn samme øyeblikk i video og tidslinje, og trykk «Synk her». Videoen følger så avspillingen. Fila blir på maskinen din.
- Siste logger ligger på startsiden (lagret i nettleseren, høyst 8 filer og 400 MB). Kan slås av under Innstillinger.
- Appen kan installeres fra nettleseren og starter uten nett. Kartbilder krever nett.
- Grafene er synkronisert med kartet: klikk i en graf for å hoppe i kartet, og avspillingen vises som en strek i grafene.
- Hendelsesliste med klikk-for-å-hoppe.
- Tastatur: mellomrom spiller av/pauser, piltastene hopper 1 s (10 s med Shift), Home/End går til start/slutt, og 1–4 velger kamera.

**Eksport**
- GPX (track med tid, høyde, fart og satellitter, pluss waypoints for events).
- KML og KMZ med animert `gx:Track` for Google Earth.
- GeoJSON.
- CSV med valgfrie kolonner og rate (1–50 Hz eller full), eller alle rå felter.
- MP4-video: følgekamera, ovenfra eller FPV, i 720p, 1080p, 1440p eller 4K og 24–60 fps, med valgfritt tidsutsnitt. Overlegg for fart, høyde, avstand og batteri, minikart og navn/tid. Hvert bilde rendres ferdig (venter på karttiles) før det kodes med WebCodecs, så videoen blir jevn uansett maskin. I Chrome og Edge skrives fila rett til disk, så også lange 4K-videoer går.

## Enheter og tolkning

| Data | Betaflight (≥ 4.0) | INAV |
|---|---|---|
| GPS-koordinater | 1e-7 grader | 1e-7 grader |
| GPS-høyde | desimeter | meter |
| GPS-fart | cm/s | cm/s |
| Kurs | 0,1° | 0,1° |
| Spenning / strøm | 0,01 V / 0,01 A | 0,01 V / 0,01 A |
| Attitude | estimeres fra gyro + akselerometer, yaw rettes mot GPS-kurs (eller fra `imuQuaternion` hvis logget) | logget `attitude[]` |

Enhetene er verifisert mot testloggene. GPS-høyden stemmer med baroen (korrelasjon > 0,95), og pitch-, roll- og yaw-fortegn stemmer med stigning og svinger målt med GPS.

**GPS og hovedlogg:** GPS-frames (lav rate) og hovedframes (høy rate) ligger på samme klokke. Kart, HUD og eksport interpolerer lineært mellom dem.

## Kjente begrensninger

- ArduPilot `.bin`: posisjon, attitude (ATT), batteri (BAT/CURR), gass (CTUN/RCOU), RSSI, flymodus, arm/disarm og failsafe (ERR). Én fil deles i flyturer etter arm/disarm. Testet mot ArduCopter 3.3 (offentlig SITL-logg) og syntetiske 4.x-meldinger.
- ArduPilot `.tlog` (MAVLink v1/v2 fra Mission Planner/QGC): posisjon (GLOBAL_POSITION_INT, fix og satellitter fra GPS_RAW_INT), hjem (HOME_POSITION), attitude, gass (VFR_HUD), batteri (BATTERY_STATUS/SYS_STATUS), servo- og RC-kanaler, RSSI, baro (SCALED_PRESSURE), flymodus og arm/disarm fra heartbeat, og tekstmeldinger. Tiden er når bakkestasjonen mottok pakken, og raten er det telemetrien ble satt opp med (ofte 2–4 Hz). Bare meldinger fra fartøyet brukes, ikke fra bakkestasjonen. Testet mot en ekte ArduPlane 4.6.3-logg.
- Testet mot Betaflight 4.2–4.3 og INAV 3.0. Nyere versjoner (BF 4.5/2025.12/2026.6, INAV 7–9) er kontrollert mot kildekoden, men ikke mot ekte logger.
- INAV før 8.0 logger hvilke moduser som er valgt med bryter, ikke hvilke som faktisk er aktive.
- Betaflight eldre enn 4.0: spenning og strøm kan ha andre enheter (du får en advarsel).
- «GPS, rå (moh.)» bruker havnivåhøyde, mens Cesium bruker ellipsoidehøyde. Forskjellen (geoiden) er ca. 40 m i Norge. Bruk «Mot terreng» eller juster manuelt.
- CSV-import er laget etter dokumentert format og ikke testet mot alle versjoner av Blackbox Explorer.
- Videoeksport krever WebCodecs (Chrome, Edge, Safari 17+). ffmpeg.wasm-reserve er ikke lagt inn.

## Struktur

```
src/parser/   blackbox-dekoder (stream, frames, parser, csv)
src/model/    flytur-modell: enheter, GPS-spor, attitude, events, sammendrag
src/map/      CesiumJS-scene, dronemodell (generert glTF), kartvisning
src/charts/   uPlot-grafer
src/export/   GPX/KML/KMZ/GeoJSON/CSV
src/video/    MP4-eksport (WebCodecs + mp4-muxer)
src/ui/       React-komponenter
src/worker/   Web Worker for parsing
tests/        tester mot ekte logger i ../testlogger
```

Parser, modell og eksport er rene TypeScript-moduler uten DOM-avhengigheter. Byggingen bruker relativ `base`, så appen kan pakkes som Mac-app med Tauri uten omskriving.

## Lisens

GPL-3.0-or-later. Dekoderen og attitude-estimeringen er portert fra Betaflight og INAV Blackbox Explorer (GPL-3.0). ArduPilot-dekoderen bygger på JsDataflashParser og modusnavn fra UAV Log Viewer (GPL-3.0).
