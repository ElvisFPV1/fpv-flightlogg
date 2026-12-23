import { describe, expect, test } from 'vitest';
import { withLogs } from './helpers/logs';
import { readFileSync, existsSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import { indexLogs, parseLog } from '../src/parser/parser';
import { buildFlight } from '../src/model/flight';
import { toGpx, toKml, toKmz, toGeoJson, toCsv, csvColumns } from '../src/export/formats';

const file = new URL('../../testlogger/bf-4.2.9_gps_3flyturer_btfl_001.bbl', import.meta.url);

withLogs(existsSync(file), 'eksport', () => {
  const data = new Uint8Array(readFileSync(file));
  const e = indexLogs(data)[2];
  const f = buildFlight(parseLog(data, e), e, 'btfl_001.bbl');
  const g = f.gps!;

  test('GPX har ett punkt per GPS-sample med tid og høyde', () => {
    const gpx = toGpx(f);
    expect((gpx.match(/<trkpt /g) ?? []).length).toBe(g.count);
    expect(gpx).toContain('<time>2022-02-05T21:39:');
    // speed/course in Garmin's namespace: plain elements inside <extensions> are not valid GPX
    expect(gpx).toMatch(/<gpxtpx:speed>\d+\.\d\d<\/gpxtpx:speed>/);
    expect(gpx).toMatch(/<ele>\d+\.\d<\/ele>/);
  });
  test('KML har gx:Track med like mange when og coord, KMZ pakker doc.kml', () => {
    const kml = toKml(f);
    expect((kml.match(/<when>/g) ?? []).length).toBe(g.count + f.events.filter((x) => x.kind !== 'mode' && x.kind !== 'resume').length);
    expect((kml.match(/<gx:coord>/g) ?? []).length).toBe(g.count);
    const files = unzipSync(toKmz(f));
    expect(strFromU8(files['doc.kml'])).toBe(kml);
  });
  test('GeoJSON er gyldig og har LineString', () => {
    const gj = JSON.parse(toGeoJson(f));
    expect(gj.type).toBe('FeatureCollection');
    expect(gj.features[0].geometry.type).toBe('LineString');
    expect(gj.features[0].geometry.coordinates.length).toBe(g.count);
    expect(gj.features[0].properties.coordTimes.length).toBe(g.count);
  });
  test('CSV med valgte kolonner og 10 Hz', () => {
    const keys = csvColumns(f).map((c) => c.key).filter((k) => ['lat', 'lon', 'gpsSpeed', 'vbat'].includes(k));
    const csv = toCsv(f, keys, 10).trim().split('\n');
    expect(csv[0].split(',').length).toBe(2 + keys.length);
    expect(csv.length).toBeGreaterThan(f.duration * 10 - 2);
    const row = csv[100].split(',');
    expect(Number(row[2])).toBeCloseTo(29.81, 1);
  });
  test('rå CSV har alle felter', () => {
    const csv = toCsv(f, [], 0, true).split('\n');
    expect(csv[0]).toContain('loopIteration');
    expect(csv.length - 2).toBe(f.raw.main.count);
  });
});
