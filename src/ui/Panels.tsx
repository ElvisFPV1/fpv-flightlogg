import { useMemo, useState } from 'react';
import type { Flight } from '../model/flight';
import { EVENT_COLORS } from './eventColors';
import { playback } from '../state/playback';
import { BUILTIN_ION_TOKEN, ionTokenOf, updateSettings, useSettings, type BaseLayer } from '../state/settings';
import { fmtDist, fmtNum, fmtTime, FW_NAMES, fmtDate } from './format';
import { csvColumns, toCsv, toGeoJson, toGpx, toKml, toKmz, toSrt, FALLBACK_START } from '../export/formats';
import { findings, recordTimes } from '../analysis/insights';
import { useDvr } from '../state/dvr';
import { recent } from '../state/recent';
import { dvrStartText } from './DvrView';
import { VideoExport } from './VideoExport';
import { WarnIcon } from './icons';

/** Seconds in each mode, longest first; empty when the whole flight was in one mode */
function timePerMode(f: Flight): [string, number][] {
  const sum = new Map<string, number>();
  f.modes.forEach((m, i) => sum.set(m.label, (sum.get(m.label) ?? 0) + (f.modes[i + 1]?.t ?? f.duration) - m.t));
  return sum.size > 1 ? [...sum].sort((a, b) => b[1] - a[1]) : [];
}

export function SummaryPanel({ flight }: { flight: Flight }) {
  const s = flight.summary;
  const dash = '–';
  const kmh = (v: number | null | undefined) => (v != null ? fmtNum(v * 3.6, 0, 'km/t') : dash);
  const at = useMemo(() => recordTimes(flight), [flight]);
  const remarks = useMemo(() => findings(flight), [flight]);
  const groups: [string, [name: string, value: string, time?: number][]][] = [
    [
      'Fart',
      [
        ['Maks', kmh(s.maxSpeed), at.maxSpeed],
        ['Snitt i bevegelse', kmh(s.avgSpeed)],
      ],
    ],
    [
      'Høyde og avstand',
      [
        ['Maks over hjem', fmtNum(s.maxAltRel, 0, 'm'), at.maxAlt],
        ['Maks over havet', fmtNum(s.maxAltMsl, 0, 'm')],
        ['Lengst fra hjem', fmtDist(s.maxDistHome), at.maxDist],
      ],
    ],
    [
      'Batteri',
      [
        ['Pakke', s.cells ? `${s.cells}S, start ${fmtNum(s.maxVoltage, 2, 'V')}` : dash],
        ['Laveste spenning', s.minVoltage != null ? `${fmtNum(s.minVoltage, 2, 'V')}${s.cells ? ` · ${fmtNum(s.minVoltage / s.cells, 2)} V/celle` : ''}` : dash, at.minVoltage],
        ['Forbruk', s.mAhUsed ? `${fmtNum(s.mAhUsed, 0, 'mAh')}${s.energyWh ? ` · ${fmtNum(s.energyWh, 1, 'Wh')}` : ''}` : dash],
        ['Forbruk per km', fmtNum(s.mAhPerKm, 0, 'mAh')],
        ['Snittstrøm', fmtNum(s.avgCurrent, 1, 'A')],
        ['Maks strøm', s.maxCurrent ? fmtNum(s.maxCurrent, 0, 'A') : dash, at.maxCurrent],
      ],
    ],
    ['Tid per flymodus', timePerMode(flight).map(([label, t]) => [label, fmtTime(t, 0)])],
    ['GPS', [['Satellitter', s.minSats != null ? `${s.minSats}–${s.maxSats}` : dash]]],
  ];
  const distance = fmtDist(s.distance);
  return (
    <div className="panel">
      <div className="meta">
        <div className="craft">{flight.craftName || 'Uten navn'}</div>
        <div className="muted">
          {FW_NAMES[flight.firmwareType]} {flight.firmwareVersion}
          {flight.craftKind === 'plane' ? ' · fly' : ''} · {fmtDate(flight.startDatetime)}
        </div>
        <div className="muted small">
          {flight.firmwareRevision} · attitude{' '}
          {flight.attitude.source === 'logged' ? 'logget' : flight.attitude.source === 'estimated' ? 'estimert fra gyro/akselerometer' : 'fra GPS-kurs'}
        </div>
      </div>
      <div className="headline">
        <div>
          <div className="hl-v">{fmtTime(s.duration)}</div>
          <div className="hl-k">Flytid</div>
        </div>
        {distance !== dash && (
          <div>
            <div className="hl-v">{distance}</div>
            <div className="hl-k">Distanse</div>
          </div>
        )}
      </div>
      {remarks.length > 0 && (
        <section>
          <h3>Verdt å se på</h3>
          <ul className="findings">
            {remarks.map((r, i) => (
              <li key={i} className={r.level}>
                {r.level === 'warn' ? <WarnIcon /> : <span className="dot" />}
                <div>
                  {r.text}
                  {r.t != null && (
                    <>
                      {' '}
                      <button className="jump" onClick={() => playback.seek(r.t!)}>
                        {fmtTime(r.t, 0)}
                      </button>
                    </>
                  )}
                  <p className="muted small">{r.hint}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {groups.map(([title, rows]) => {
        const shown = rows.filter(([, v]) => v !== dash);
        if (!shown.length) return null;
        return (
          <section key={title}>
            <h3>{title}</h3>
            <table className="stats">
              <tbody>
                {shown.map(([k, v, t]) => (
                  <tr key={k}>
                    <td>{k}</td>
                    <td>
                      {t != null ? (
                        <button className="jump" onClick={() => playback.seek(t)} title={`Hopp til ${fmtTime(t)}`}>
                          {v}
                        </button>
                      ) : (
                        v
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        );
      })}
      {!flight.gps && <p className="muted small">Fart, høyde og avstand krever GPS i loggen.</p>}
      {flight.warnings.length > 0 && (
        <div className="warnings">
          {flight.warnings.map((w, i) => (
            <div key={i}>
              <WarnIcon /> <span>{w}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function EventsPanel({ flight }: { flight: Flight }) {
  return (
    <div className="panel">
      <ul className="events">
        {flight.events.map((e, i) => (
          <li key={i}>
            <button onClick={() => playback.seek(e.t)}>
              <span className="dot" style={{ background: EVENT_COLORS[e.kind] }} />
              <span className="et">{fmtTime(e.t)}</span>
              <span>{e.label}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="muted small">Klikk på en hendelse for å hoppe dit.</p>
    </div>
  );
}

function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function ExportPanel({ flight }: { flight: Flight }) {
  const base = `${(flight.craftName || flight.fileName.replace(/\.[^.]+$/, '')).replace(/[^\p{L}\p{N}_-]+/gu, '_')}${flight.logIndex ? `_${flight.logIndex + 1}` : ''}`;
  const cols = useMemo(() => csvColumns(flight), [flight]);
  const [selected, setSelected] = useState<string[]>(() =>
    cols.map((c) => c.key).filter((k) => ['lat', 'lon', 'gpsAltRel', 'gpsSpeed', 'throttle', 'vbat', 'current', 'mah', 'rssi', 'gpsSats', 'gpsDist'].includes(k)),
  );
  const [rate, setRate] = useState(10);
  const [rawChoice, setRaw] = useState(false);
  // ArduPilot logs have no fixed main frame layout; the .bin itself is the raw data
  const raw = rawChoice && flight.firmwareType !== 'ardupilot';
  const [err, setErr] = useState<string | null>(null);
  const run = (fn: () => void) => {
    try {
      setErr(null);
      fn();
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const gps = !!flight.gps;
  const video = useDvr();
  const start = video?.start;
  return (
    <div className="panel">
      <h3>Rute</h3>
      {!gps && <p className="muted">Ingen GPS-data i denne flyturen, så ruteeksport er ikke tilgjengelig.</p>}
      {gps && !flight.startDatetime && (
        <p className="muted small">Loggen mangler starttidspunkt. Tider i filene regnes fra {FALLBACK_START.slice(0, 10)}.</p>
      )}
      <div className="btn-row">
        <button disabled={!gps} onClick={() => run(() => download(`${base}.gpx`, toGpx(flight), 'application/gpx+xml'))}>GPX</button>
        <button disabled={!gps} onClick={() => run(() => download(`${base}.kml`, toKml(flight), 'application/vnd.google-earth.kml+xml'))}>KML</button>
        <button disabled={!gps} onClick={() => run(() => download(`${base}.kmz`, toKmz(flight) as BlobPart, 'application/vnd.google-earth.kmz'))}>KMZ</button>
        <button disabled={!gps} onClick={() => run(() => download(`${base}.geojson`, toGeoJson(flight), 'application/geo+json'))}>GeoJSON</button>
      </div>
      <p className="muted small">KML/KMZ har animert gx:Track for Google Earth. Høyder er GPS-høyde (moh.).</p>

      <h3>Telemetri som undertekst (SRT)</h3>
      <p className="muted small">
        Fart, høyde, avstand, batteri og modus som undertekster til DVR- eller GoPro-opptaket.{' '}
        {start != null
          ? `Tidene følger «${video!.name}», som ${dvrStartText(start)}.`
          : 'Tidene regnes fra loggstart. Legg til og synk videoen ved tidslinja først, så passer de til opptaket.'}
      </p>
      <div className="btn-row">
        <button onClick={() => run(() => download(`${start != null ? video!.name.replace(/\.[^.]+$/, '') : base}.srt`, toSrt(flight, start ?? 0), 'application/x-subrip'))}>SRT</button>
      </div>

      <h3>CSV</h3>
      {flight.firmwareType !== 'ardupilot' && (
        <label className="row">
          <input type="checkbox" checked={raw} onChange={(e) => setRaw(e.target.checked)} /> Alle rå felter (som logget, full rate)
        </label>
      )}
      {!raw && (
        <>
          <label className="row">
            Rate
            <select value={rate} onChange={(e) => setRate(Number(e.target.value))}>
              <option value={1}>1 Hz</option>
              <option value={5}>5 Hz</option>
              <option value={10}>10 Hz</option>
              <option value={50}>50 Hz</option>
              <option value={0}>Full (hver logget frame)</option>
            </select>
          </label>
          <div className="col-list">
            {cols.map((c) => (
              <label key={c.key}>
                <input
                  type="checkbox"
                  checked={selected.includes(c.key)}
                  onChange={(e) => setSelected((s) => (e.target.checked ? [...s, c.key] : s.filter((x) => x !== c.key)))}
                />
                {c.label}
              </label>
            ))}
          </div>
        </>
      )}
      <div className="btn-row">
        <button className="primary" onClick={() => run(() => download(`${base}${raw ? '_raw' : ''}.csv`, toCsv(flight, selected, rate, raw), 'text/csv'))}>Last ned CSV</button>
      </div>
      {err && <div className="error small">{err}</div>}

      <h3>Video (MP4)</h3>
      <VideoExport flight={flight} />
    </div>
  );
}

export function SettingsPanel() {
  const s = useSettings();
  return (
    <div className="panel">
      <h3>Kart</h3>
      <label className="row">
        Bakgrunn
        <select value={s.baseLayer} onChange={(e) => updateSettings({ baseLayer: e.target.value as BaseLayer })}>
          <option value="esri">Flyfoto (Esri)</option>
          <option value="kartverket">Topografisk (Kartverket, Norge)</option>
          <option value="osm">Kart (OpenStreetMap)</option>
          <option value="ion" disabled={!ionTokenOf(s)}>
            Flyfoto (Cesium ion / Bing){ionTokenOf(s) ? '' : ' – krever token'}
          </option>
        </select>
      </label>
      <label className="row">
        <input type="checkbox" checked={s.useTerrain} onChange={(e) => updateSettings({ useTerrain: e.target.checked })} /> 3D-terreng (krever Cesium ion-token)
      </label>
      <label className="col">
        Cesium ion-token
        <input
          type="password"
          value={s.ionToken}
          placeholder="Lim inn gratis token fra ion.cesium.com"
          onChange={(e) => updateSettings({ ionToken: e.target.value.trim() })}
        />
        <span className="muted small">
          {BUILTIN_ION_TOKEN
            ? 'Nettsiden har et innebygd token, så dette feltet kan stå tomt. Legger du inn ditt eget, brukes det i stedet (lagres bare i denne nettleseren).'
            : 'Gir terreng, Bing-flyfoto og 3D-bygg. Lagres bare i denne nettleseren. Uten token vises kartet på en flat jordklode.'}
        </span>
      </label>
      <label className="row">
        <input type="checkbox" checked={s.showGroundTrack} onChange={(e) => updateSettings({ showGroundTrack: e.target.checked })} /> Vis skygge av ruta på bakken
      </label>
      <h3>Kamera</h3>
      <label className="row">
        Følgeavstand
        <input type="range" min={10} max={200} value={s.followDistance} onChange={(e) => updateSettings({ followDistance: Number(e.target.value) })} />
        {s.followDistance} m
      </label>
      <label className="row">
        FPV-kameravinkel
        <input type="range" min={0} max={60} value={s.fpvUptilt} onChange={(e) => updateSettings({ fpvUptilt: Number(e.target.value) })} />
        {s.fpvUptilt}°
      </label>
      <h3>Lagring</h3>
      <label className="row">
        <input
          type="checkbox"
          checked={s.keepRecent}
          onChange={(e) => {
            updateSettings({ keepRecent: e.target.checked });
            if (!e.target.checked) recent.clear();
          }}
        />{' '}
        Husk de siste loggene på startsiden
      </label>
      <p className="muted small">Alt kjører lokalt i nettleseren. Loggfiler lastes aldri opp. Karttiles hentes fra valgt kartleverandør.</p>
    </div>
  );
}
