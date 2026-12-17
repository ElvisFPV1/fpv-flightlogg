# ArduPilot-støtte (.bin) – kort design

Dato: 2026-12-17. Godkjent av Sigve i chat («kjør på»).

## Hensikt
Appen skal kunne åpne ArduPilot-logger (DataFlash `.bin` fra SD-kort) med samme flyrute i 3D, avspilling,
grafer, tidslinje og eksport som for Betaflight/INAV. Forbilde: UAV Log Viewer / plot.ardupilot.org.

## Mål
- Gjenkjenne `.bin` automatisk (magisk header A3 95 + FMT), vise ArduPilot-type (Copter/Plane/…) og versjon (fra MSG «ArduCopter V4.x.y»).
- Dele én `.bin` i flyturer etter arm/disarm (EV/ARM-meldinger), listet i samme velger som BF-logger. Ingen arm → hele loggen som én.
- Lage samme `Flight`-modell som `buildFlight`, så kart, grafer, tidslinje, eksport og video virker uten endringer.
- Hente: GPS (Lat/Lng/Alt/Spd/GCrs/NSats, tid via TimeUS), hjem fra ORGN (ellers første fix ved arm),
  ATT (Roll/Pitch/Yaw i grader → attitude.source = 'logged'), BARO/CTUN-høyde, BAT (Volt/Curr/CurrTot),
  RCOU (motorer/gass), CTUN.ThO der den finnes, RCIN og RSSI/LQ, MODE (flymodusnavn per kjøretøytype), ERR/EV (failsafe, arm/disarm).
- Fly (Plane) → flymodell, ellers quad-modellen.
- Tester mot en offentlig ArduPilot-eksempellogg, og Sigves egen logg når den finnes.

## Ikke-mål (nå)
- `.tlog` (MAVLink-telemetri) og tekst-`.log`.
- Misjoner/veipunkter (CMD), parametervisning, PID-analyse utover de sporene som finnes.

## Begrensninger
- Alt lokalt i nettleseren, kjøres i parse-workeren som i dag.
- GPL-3: dekoder kan ta utgangspunkt i UAV Log Viewer sin DataflashParser hvis lisensen bekreftes som GPL-3-kompatibel; ellers skriver vi egen (formatet er enkelt og selvbeskrivende).
- Enheter tas fra FMTU/MULT der de finnes, ikke gjettes. Usikre felt flagges som advarsel.

## Tilnærminger
1. **Ny leser + egen builder til `Flight` (valgt).** Ren separasjon, ingen risiko for BF/INAV-koden, ArduPilot-felt mappes direkte.
2. Oversette ArduPilot til BF-lignende `ParsedLog` og gjenbruke `buildFlight`. Avvist: BF-enheter og feltnavn passer dårlig, og ATT/høyde ville måtte forfalskes.
3. Porte hele UAV Log Viewer-pipelinen. Avvist: stort, Vue-bundet, mye vi ikke trenger.

## Overlatt til byggeren
Filstruktur under `src/parser/ardupilot/`, hvordan `raw` fylles for rådatavisning, eksakt modusnavn-tabell, hvilke serier som vises som standard.
