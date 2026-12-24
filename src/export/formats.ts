/**
 * File exports: GPX, KML/KMZ (animated gx:Track), GeoJSON and CSV.
 * Pure functions so they can be tested and later reused in a Tauri build.
 */
import { zipSync, strToU8 } from 'fflate';
import type { Flight } from '../model/flight';
import { interpAt } from '../model/math';
import { sampleFlight } from '../model/sample';
import { fmtDist, fmtNum, fmtTime } from '../ui/format';

export const FALLBACK_START = '2000-01-01T00:00:00Z';

export function flightStartMs(f: Flight): number {
  const d = f.startDatetime ? Date.parse(f.startDatetime) : NaN;
  return Number.isFinite(d) ? d : Date.parse(FALLBACK_START);
}

const iso = (ms: number) => new Date(ms).toISOString();
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export function flightTitle(f: Flight) {
  return `${f.craftName || 'FPV'} – ${f.fileName}${f.logIndex ? ` #${f.logIndex + 1}` : ''}`;
}

function requireGps(f: Flight) {
  if (!f.gps || f.gps.count < 2) throw new Error('Flyturen har ingen GPS-data å eksportere.');
  return f.gps;
}

export function toGpx(f: Flight): string {
  const g = requireGps(f);
  const start = flightStartMs(f);
  const pts: string[] = [];
  for (let k = 0; k < g.count; k++) {
    pts.push(
      `      <trkpt lat="${g.lat[k].toFixed(7)}" lon="${g.lon[k].toFixed(7)}"><ele>${g.altMsl[k].toFixed(1)}</ele>` +
        `<time>${iso(start + g.t[k] * 1000)}</time><sat>${g.numSat[k]}</sat>` +
        `<extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>${g.speed[k].toFixed(2)}</gpxtpx:speed><gpxtpx:course>${g.course[k].toFixed(1)}</gpxtpx:course></gpxtpx:TrackPointExtension></extensions></trkpt>`,
    );
  }
  const wpts = f.events
    .filter((e) => e.kind !== 'mode' && e.kind !== 'resume')
    .map((e) => {
      const la = interpAt(g.t, g.lat, e.t);
      const lo = interpAt(g.t, g.lon, e.t);
      return `  <wpt lat="${la.toFixed(7)}" lon="${lo.toFixed(7)}"><ele>${interpAt(g.t, g.altMsl, e.t).toFixed(1)}</ele><time>${iso(start + e.t * 1000)}</time><name>${esc(e.label)}</name></wpt>`;
    });
  if (f.home) wpts.unshift(`  <wpt lat="${f.home.lat.toFixed(7)}" lon="${f.home.lon.toFixed(7)}"><name>Hjem</name></wpt>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="FPV Flightlogg" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2">
  <metadata><name>${esc(flightTitle(f))}</name><time>${iso(start)}</time></metadata>
${wpts.join('\n')}
  <trk>
    <name>${esc(flightTitle(f))}</name>
    <src>${esc(f.firmwareRevision)}</src>
    <trkseg>
${pts.join('\n')}
    </trkseg>
  </trk>
</gpx>
`;
}

export function toKml(f: Flight): string {
  const g = requireGps(f);
  const start = flightStartMs(f);
  const whens: string[] = [];
  const coords: string[] = [];
  const line: string[] = [];
  for (let k = 0; k < g.count; k++) {
    whens.push(`        <when>${iso(start + g.t[k] * 1000)}</when>`);
    const c = `${g.lon[k].toFixed(7)} ${g.lat[k].toFixed(7)} ${g.altMsl[k].toFixed(1)}`;
    coords.push(`        <gx:coord>${c}</gx:coord>`);
    line.push(c.replace(/ /g, ','));
  }
  const speedKmh = Array.from(g.speed, (v) => (v * 3.6).toFixed(1)).join(' ');
  const altRel = Array.from(g.altRel, (v) => v.toFixed(1)).join(' ');
  const events = f.events
    .filter((e) => e.kind !== 'mode' && e.kind !== 'resume')
    .map((e) => {
      const la = interpAt(g.t, g.lat, e.t);
      const lo = interpAt(g.t, g.lon, e.t);
      const al = interpAt(g.t, g.altMsl, e.t);
      return `    <Placemark><name>${esc(e.label)}</name><TimeStamp><when>${iso(start + e.t * 1000)}</when></TimeStamp><styleUrl>#event</styleUrl><Point><altitudeMode>absolute</altitudeMode><coordinates>${lo.toFixed(7)},${la.toFixed(7)},${al.toFixed(1)}</coordinates></Point></Placemark>`;
    });
  const home = f.home
    ? `    <Placemark><name>Hjem</name><styleUrl>#home</styleUrl><Point><altitudeMode>clampToGround</altitudeMode><coordinates>${f.home.lon.toFixed(7)},${f.home.lat.toFixed(7)},0</coordinates></Point></Placemark>`
    : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
<Document>
  <name>${esc(flightTitle(f))}</name>
  <description>${esc(f.firmwareRevision)}. Høyde: GPS (moh.).</description>
  <Style id="track"><LineStyle><color>ff00bbff</color><width>3</width></LineStyle><IconStyle><scale>1.2</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/airports.png</href></Icon></IconStyle></Style>
  <Style id="path"><LineStyle><color>ff00bbff</color><width>3</width></LineStyle><PolyStyle><color>4000bbff</color></PolyStyle></Style>
  <Style id="event"><IconStyle><color>ff00a5ff</color><Icon><href>http://maps.google.com/mapfiles/kml/shapes/caution.png</href></Icon></IconStyle></Style>
  <Style id="home"><IconStyle><color>ff00ff00</color><Icon><href>http://maps.google.com/mapfiles/kml/paddle/H.png</href></Icon></IconStyle></Style>
  <Schema id="fpv"><gx:SimpleArrayField name="speed" type="float"><displayName>Fart (km/t)</displayName></gx:SimpleArrayField><gx:SimpleArrayField name="altRel" type="float"><displayName>Høyde over hjem (m)</displayName></gx:SimpleArrayField></Schema>
${home}
  <Folder><name>Events</name>
${events.join('\n')}
  </Folder>
  <Placemark>
    <name>Flyrute (statisk)</name>
    <styleUrl>#path</styleUrl>
    <LineString><extrude>1</extrude><tessellate>0</tessellate><altitudeMode>absolute</altitudeMode><coordinates>${line.join(' ')}</coordinates></LineString>
  </Placemark>
  <Placemark>
    <name>Flytur (animert)</name>
    <styleUrl>#track</styleUrl>
    <gx:Track>
      <altitudeMode>absolute</altitudeMode>
${whens.join('\n')}
${coords.join('\n')}
      <ExtendedData><SchemaData schemaUrl="#fpv">
        <gx:SimpleArrayData name="speed"><gx:value>${speedKmh.split(' ').join('</gx:value><gx:value>')}</gx:value></gx:SimpleArrayData>
        <gx:SimpleArrayData name="altRel"><gx:value>${altRel.split(' ').join('</gx:value><gx:value>')}</gx:value></gx:SimpleArrayData>
      </SchemaData></ExtendedData>
    </gx:Track>
  </Placemark>
</Document>
</kml>
`;
}

export function toKmz(f: Flight): Uint8Array {
  return zipSync({ 'doc.kml': strToU8(toKml(f)) }, { level: 6 });
}

export function toGeoJson(f: Flight): string {
  const g = requireGps(f);
  const start = flightStartMs(f);
  const coordinates: number[][] = [];
  const times: string[] = [];
  for (let k = 0; k < g.count; k++) {
    coordinates.push([round(g.lon[k], 7), round(g.lat[k], 7), round(g.altMsl[k], 1)]);
    times.push(iso(start + g.t[k] * 1000));
  }
  const features: object[] = [
    {
      type: 'Feature',
      properties: {
        name: flightTitle(f),
        firmware: f.firmwareRevision,
        craft: f.craftName,
        coordTimes: times,
        speed_kmh: Array.from(g.speed, (v) => round(v * 3.6, 1)),
        alt_rel_m: Array.from(g.altRel, (v) => round(v, 1)),
        sats: Array.from(g.numSat),
      },
      geometry: { type: 'LineString', coordinates },
    },
  ];
  if (f.home) {
    features.push({ type: 'Feature', properties: { name: 'Hjem', kind: 'home' }, geometry: { type: 'Point', coordinates: [f.home.lon, f.home.lat] } });
  }
  for (const e of f.events) {
    if (e.kind === 'mode' || e.kind === 'resume') continue;
    features.push({
      type: 'Feature',
      properties: { name: e.label, kind: e.kind, t: round(e.t, 2), time: iso(start + e.t * 1000) },
      geometry: { type: 'Point', coordinates: [round(interpAt(g.t, g.lon, e.t), 7), round(interpAt(g.t, g.lat, e.t), 7), round(interpAt(g.t, g.altMsl, e.t), 1)] },
    });
  }
  return JSON.stringify({ type: 'FeatureCollection', features }, null, 1);
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;

export interface CsvColumn {
  key: string;
  label: string;
}

/** Columns available for CSV export (main series + GPS columns interpolated to the main rate) */
export function csvColumns(f: Flight): CsvColumn[] {
  const cols: CsvColumn[] = f.series.filter((s) => s.base === 'main').map((s) => ({ key: s.key, label: s.unit ? `${s.label} (${s.unit})` : s.label }));
  if (f.gps) {
    cols.unshift(
      { key: 'lat', label: 'Breddegrad' },
      { key: 'lon', label: 'Lengdegrad' },
      { key: 'gpsAltMsl', label: 'GPS-høyde (moh.)' },
      { key: 'gpsAltRel', label: 'Høyde over hjem (m)' },
      { key: 'gpsSpeed', label: 'Fart (km/t)' },
      { key: 'gpsCourse', label: 'Kurs (°)' },
      { key: 'gpsSats', label: 'Satellitter' },
      { key: 'gpsDist', label: 'Avstand fra hjem (m)' },
    );
  }
  cols.push({ key: 'heading', label: 'Heading (°)' });
  return cols;
}

/**
 * CSV with one row per sample at the chosen rate (Hz, 0 = every logged main frame).
 * GPS values are linearly interpolated to the row times.
 */
export function toCsv(f: Flight, keys: string[], rateHz: number, raw = false): string {
  if (raw) return rawCsv(f);
  const rows: string[] = [];
  const cols = csvColumns(f).filter((c) => keys.includes(c.key));
  rows.push(['tid_s', 'tidspunkt', ...cols.map((c) => c.label)].map(csvCell).join(','));
  const start = flightStartMs(f);
  const times: number[] = [];
  if (rateHz > 0) for (let t = 0; t <= f.duration; t += 1 / rateHz) times.push(t);
  const useMain = rateHz <= 0;
  const n = useMain ? f.time.length : times.length;
  const g = f.gps;
  const getters = cols.map((c) => {
    const s = f.series.find((x) => x.key === c.key && x.base === 'main');
    if (s) return (t: number, i: number) => (useMain ? s.values[i] : interpAt(f.time, s.values, t));
    if (c.key === 'heading') return (t: number, i: number) => (useMain ? f.attitude.yaw[i] : interpAt(f.time, f.attitude.yaw, t));
    if (!g) return () => NaN;
    const arr: Record<string, ArrayLike<number>> = {
      lat: g.lat,
      lon: g.lon,
      gpsAltMsl: g.altMsl,
      gpsAltRel: g.altRel,
      gpsSpeed: Array.from(g.speed, (v) => v * 3.6),
      gpsCourse: g.course,
      gpsSats: g.numSat,
      gpsDist: g.distHome,
    };
    const a = arr[c.key];
    return (t: number) => (a ? interpAt(g.t, a, t) : NaN);
  });
  const digits = cols.map((c) => (c.key === 'lat' || c.key === 'lon' ? 7 : 3));
  for (let i = 0; i < n; i++) {
    const t = useMain ? f.time[i] : times[i];
    const vals = getters.map((get, k) => {
      const v = get(t, i);
      return Number.isFinite(v) ? String(round(v, digits[k])) : '';
    });
    rows.push([t.toFixed(4), iso(start + t * 1000), ...vals].join(','));
  }
  return rows.join('\n') + '\n';
}

/** All raw decoded main fields, as logged (firmware units) */
function rawCsv(f: Flight): string {
  const m = f.raw.main;
  const lines = [m.names.map(csvCell).join(',')];
  const timeIdx = m.names.indexOf('time');
  for (let i = 0; i < m.count; i++) {
    const row: string[] = new Array(m.stride);
    for (let k = 0; k < m.stride; k++) row[k] = String(k === timeIdx ? m.time[i] : m.values[i * m.stride + k]);
    lines.push(row.join(','));
  }
  return lines.join('\n') + '\n';
}

function csvCell(s: string) {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 12345.678 s -> 03:25:45,678 */
function srtTime(s: number) {
  const ms = Math.max(0, Math.round(s * 1000));
  const p = (v: number, n = 2) => String(v).padStart(n, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
}

/**
 * Telemetry as subtitles for the DVR or GoPro video. `videoStart` is the flight time (s) at the first video frame;
 * it is negative when the recording started before arming.
 */
export function toSrt(f: Flight, videoStart = 0, step = 0.5): string {
  const cues: string[] = [];
  const first = Math.max(0, videoStart);
  for (let t = first; t < f.duration; t += step) {
    const s = sampleFlight(f, t);
    const alt = s.altRel ?? s.baroAlt;
    const line1 = [s.speed != null && fmtNum(s.speed * 3.6, 0, 'km/t'), alt != null && fmtNum(alt, 0, 'm'), s.distHome != null && fmtDist(s.distHome)];
    const line2 = [s.vbat != null && fmtNum(s.vbat, 1, 'V'), s.current != null && fmtNum(s.current, 0, 'A'), s.mah != null && fmtNum(s.mah, 0, 'mAh'), s.mode, fmtTime(t, 0)];
    const text = [line1, line2].map((l) => l.filter(Boolean).join('  ')).filter(Boolean);
    cues.push(`${cues.length + 1}\n${srtTime(t - videoStart)} --> ${srtTime(Math.min(t + step, f.duration) - videoStart)}\n${text.join('\n')}\n`);
  }
  return cues.join('\n');
}
