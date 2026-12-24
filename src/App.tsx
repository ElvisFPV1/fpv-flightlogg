import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useLogLoader } from './ui/useLogLoader';
import { Timeline } from './ui/Timeline';
import { Charts } from './charts/Charts';
import { EventsPanel, ExportPanel, SettingsPanel, SummaryPanel } from './ui/Panels';
import { HudOverlay } from './ui/HudOverlay';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { fmtBytes, fmtDate, fmtDist, fmtTime, FW_NAMES } from './ui/format';
import { resolveCraftKind } from './model/craftKind';
import { useSettings } from './state/settings';
import { updateSettings } from './state/settings';
import { dvr, isVideoFile, useDvr } from './state/dvr';
import { recent, type RecentInfo } from './state/recent';
import { DvrView } from './ui/DvrView';
import type { LogIndexEntry } from './parser/parser';
import type { Flight } from './model/flight';
import { CloseIcon } from './ui/icons';
import exampleRoute from './assets/eksempel-flyrute.jpg';

// Cesium is several MB, so the start page doesn't wait for it; it is fetched as soon as a file is on its way
const loadMap = () => import('./map/MapView');
const MapView = lazy(loadMap);

const AnalysisView = lazy(() => import('./analysis/AnalysisView'));

type Tab = 'summary' | 'events' | 'export' | 'settings';

export default function App() {
  const loader = useLogLoader();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [tab, setTab] = useState<Tab>('summary');

  const hasFlight = useRef(false);
  const video = useDvr();

  // Drag and drop anywhere
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) {
        e.preventDefault();
        setDragOver(true);
      }
    };
    const leave = (e: DragEvent) => {
      if (e.relatedTarget === null) setDragOver(false);
    };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const f = e.dataTransfer?.files?.[0];
      if (!f) return;
      // A video belongs to the flight that is open
      if (isVideoFile(f) && hasFlight.current) dvr.open(f);
      else loader.openFile(f);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, [loader.openFile]);

  const openPicker = () => inputRef.current?.click();
  const { flight: logged, entries } = loader;
  hasFlight.current = !!logged;
  const { craftOverrides, lowerView } = useSettings();
  const craftKind = logged ? resolveCraftKind(logged, craftOverrides) : 'quad';
  // Summary, export and video see the chosen craft type; the map gets the log's own object
  const flight = useMemo(() => (logged && logged.craftKind !== craftKind ? { ...logged, craftKind } : logged), [logged, craftKind]);

  useEffect(() => {
    if (loader.fileName) loadMap().catch(() => {}); // a failure is shown by the error boundary when the map is needed
  }, [loader.fileName]);

  useEffect(() => {
    if (logged) dvr.setFlight(logged.id);
  }, [logged]);

  // Another file is another flying session, so its video is of no use any more
  useEffect(() => dvr.close, [loader.fileName]);

  useEffect(() => {
    document.title = loader.fileName ? `${loader.fileName} – FPV Flightlogg` : 'FPV Flightlogg';
  }, [loader.fileName]);

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={loader.close} title="Til startsiden">
          FPV <span>Flightlogg</span>
        </button>
        {loader.fileName && <div className="file">{loader.fileName}</div>}
        {flight && entries.length > 1 && (
          <select
            className="flight-select"
            value={loader.selected ?? 0}
            onChange={(e) => loader.select(Number(e.target.value))}
            title="Velg flytur i fila"
          >
            {entries.map((e) => (
              <option key={e.index} value={e.index}>
                Flytur {e.index + 1} · {entrySize(e)}
                {e.logStartDatetime ? ` · ${fmtDate(e.logStartDatetime)}` : ''}
              </option>
            ))}
          </select>
        )}
        {flight && entries.length > 1 && (
          <button className="ghost" onClick={loader.backToList}>
            Alle flyturer
          </button>
        )}
        <div className="spacer" />
        <button className={loader.fileName ? '' : 'primary'} onClick={openPicker}>
          Åpne logg
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".bbl,.bfl,.txt,.csv,.bin,.tlog,.rlog,.BBL,.BFL,.TXT,.CSV,.BIN,.TLOG,.RLOG"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) loader.openFile(f);
            e.target.value = '';
          }}
        />
      </header>

      {loader.error && (
        <div className="banner error" role="alert">
          <span className="banner-text">{loader.error}</span>
          <button className="close" onClick={loader.clearError} aria-label="Lukk feilmeldingen" title="Lukk">
            <CloseIcon />
          </button>
        </div>
      )}
      {loader.busy && (
        <div className="banner busy" role="status">
          {loader.busy}
        </div>
      )}

      {!loader.fileName && <Landing onOpen={openPicker} onFile={loader.openFile} />}

      {loader.fileName && !flight && entries.length > 1 && !loader.busy && (
        <FlightList entries={entries} onSelect={loader.select} />
      )}

      {flight && (
        <main className="workspace">
          <section className="main-col">
            <div className={`viewport${logged?.gps ? '' : ' compact'}${video ? ' split' : ''}`}>
              <div className="view-cell">
              {logged?.gps ? (
                <ErrorBoundary
                  title="Kartet kunne ikke startes"
                  hint="3D-kartet trenger WebGL. Slå på maskinvareakselerasjon i nettleseren, eller last siden på nytt. Grafer, sammendrag og eksport virker uansett."
                >
                  <Suspense fallback={<div className="map-loading">Laster kart …</div>}>
                    <MapView flight={logged} craftKind={craftKind} />
                  </Suspense>
                </ErrorBoundary>
              ) : (
                <NoGps flight={flight} />
              )}
              </div>
              {video && <DvrView video={video} />}
            </div>
            <Timeline flight={flight} />
            <div className="lower-tabs" role="group" aria-label="Visning under tidslinja">
              <button className={lowerView === 'charts' ? 'active' : ''} aria-pressed={lowerView === 'charts'} onClick={() => updateSettings({ lowerView: 'charts' })}>
                Grafer
              </button>
              <button className={lowerView === 'analysis' ? 'active' : ''} aria-pressed={lowerView === 'analysis'} onClick={() => updateSettings({ lowerView: 'analysis' })}>
                Analyse
              </button>
            </div>
            {lowerView === 'analysis' ? (
              <div className="lower-body">
              <ErrorBoundary key={flight.id} title="Analysen feilet" hint="Prøv å laste siden på nytt. Resten av appen virker som før.">
                <Suspense fallback={<div className="empty">Laster analyse …</div>}>
                  <AnalysisView flight={flight} />
                </Suspense>
              </ErrorBoundary>
              </div>
            ) : (
              <Charts key={flight.id} flight={flight} />
            )}
          </section>
          <aside className="side" aria-label="Detaljer om flyturen">
            <nav className="tabs">
              {(
                [
                  ['summary', 'Sammendrag'],
                  ['events', `Hendelser ${flight.events.length}`],
                  ['export', 'Eksport'],
                  ['settings', 'Innstillinger'],
                ] as [Tab, string][]
              ).map(([id, label]) => (
                <button key={id} className={tab === id ? 'active' : ''} aria-pressed={tab === id} onClick={() => setTab(id)}>
                  {label}
                </button>
              ))}
            </nav>
            {tab === 'summary' && <SummaryPanel flight={flight} />}
            {tab === 'events' && <EventsPanel flight={flight} />}
            {tab === 'export' && <ExportPanel key={flight.id} flight={flight} />}
            {tab === 'settings' && <SettingsPanel />}
          </aside>
        </main>
      )}

      {dragOver && <div className="drop-overlay">{flight ? 'Slipp en logg, eller en video fra flyturen' : 'Slipp loggfila her'}</div>}
    </div>
  );
}

function RecentLogs({ onFile }: { onFile: (f: File) => void }) {
  const [rows, setRows] = useState<RecentInfo[]>([]);
  const refresh = () => recent.list().then(setRows);
  useEffect(() => void refresh(), []);
  if (!rows.length) return null;
  return (
    <section className="recent">
      <header>
        <h2>Siste logger</h2>
        <button className="link" onClick={() => recent.clear().then(refresh)}>
          Tøm lista
        </button>
      </header>
      <ul>
        {rows.map((r) => (
          <li key={r.id}>
            <button className="recent-open" onClick={() => recent.file(r.id).then((f) => (f ? onFile(f) : refresh()))}>
              <span className="recent-name">{r.name}</span>
              <span className="muted small">
                {[
                  r.craft,
                  r.date && fmtDate(r.date),
                  r.flights > 1 && `${r.flights} flyturer`,
                  r.duration && fmtTime(r.duration, 0),
                  r.distance && fmtDist(r.distance),
                  fmtBytes(r.size),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </button>
            <button className="close" onClick={() => recent.remove(r.id).then(refresh)} aria-label={`Fjern ${r.name} fra lista`} title="Fjern fra lista">
              <CloseIcon />
            </button>
          </li>
        ))}
      </ul>
      <p className="muted small">Kopier som bare ligger i denne nettleseren.</p>
    </section>
  );
}

function Landing({ onOpen, onFile }: { onOpen: () => void; onFile: (f: File) => void }) {
  return (
    <main className="landing">
      <div className="landing-text">
        <h1>
          Se flyturen din i 3D, rett fra <span className="nowrap">blackbox-loggen</span>
        </h1>
        <p className="lead">
          Åpne en logg fra Betaflight, INAV eller ArduPilot. Har dronen logget GPS, får du flyruta over terrenget med avspilling, grafer og eksport til GPX, KML og
          video.
        </p>
        <div className="landing-actions">
          <button className="primary" onClick={onOpen}>
            Velg loggfil
          </button>
          <span className="muted">eller dra fila inn i vinduet</span>
        </div>
        <RecentLogs onFile={onFile} />
        <dl className="landing-facts">
          <dt>Filer</dt>
          <dd>.bbl, .bfl og .txt fra Betaflight/INAV, .bin, .tlog og .rlog fra ArduPilot, eller CSV fra Blackbox Explorer</dd>
          <dt>Personvern</dt>
          <dd>Loggen leses i nettleseren din og lastes aldri opp.</dd>
          <dt>Uten GPS</dt>
          <dd>Du får sammendrag, grafer og hendelser, men ikke kart.</dd>
        </dl>
      </div>
      <figure className="landing-shot">
        <img src={exampleRoute} alt="Flyrute vist i 3D over flyfoto, farget fra grønt til rødt etter fart" width={1200} height={754} />
        <figcaption>Eksempel fra en offentlig INAV-testlogg: fly øst for Berlin, farget etter fart. Kart: Google.</figcaption>
      </figure>
    </main>
  );
}

/** ArduPilot files are split by arm/disarm, so each flight has a length but no size of its own */
function entrySize(e: LogIndexEntry) {
  return e.tStartUs != null && e.tEndUs != null ? fmtTime((e.tEndUs - e.tStartUs) / 1e6, 0) : fmtBytes(e.bytes);
}

function FlightList({ entries, onSelect }: { entries: ReturnType<typeof useLogLoader>['entries']; onSelect: (i: number) => void }) {
  const timed = entries.some((e) => e.tStartUs != null);
  return (
    <div className="flight-list">
      <h2>Fila inneholder {entries.length} flyturer</h2>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Tidspunkt</th>
            <th>Fartøy</th>
            <th>Firmware</th>
            <th>{timed ? 'Varighet' : 'Størrelse'}</th>
            <th>GPS-felt</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.index} onClick={() => onSelect(e.index)} className={e.bytes < 4000 ? 'tiny' : ''}>
              <td>
                <button className="small" aria-label={`Åpne flytur ${e.index + 1}`}>
                  {e.index + 1}
                </button>
              </td>
              <td>{fmtDate(e.logStartDatetime)}</td>
              <td>{e.craftName || '–'}</td>
              <td>
                {FW_NAMES[e.firmwareType]} {e.firmwareVersion}
              </td>
              <td>{entrySize(e)}</td>
              <td>{e.hasGpsFields ? 'ja' : 'nei'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!timed && <p className="muted small">Svært små logger (gråtonet) er ofte bare arming uten flyging.</p>}
    </div>
  );
}

function NoGps({ flight }: { flight: Flight }) {
  return (
    <div className="no-gps">
      <div className="no-gps-card">
        <h2>Ingen flyrute å vise</h2>
        <p>{flight.gpsMessage}</p>
        <p className="muted small">
          For å få kart: koble til GPS, sørg for fix før arming, og at GPS-felt logges i blackbox (Betaflight: <code>set blackbox_disable_gps = OFF</code>; INAV logger GPS
          som standard; ArduPilot: GPS i <code>LOG_BITMASK</code>). Analysen og grafene under fungerer uansett.
        </p>
      </div>
      <HudOverlay flight={flight} />
    </div>
  );
}
