import { useEffect, useRef, useState } from 'react';
import { useLogLoader } from './ui/useLogLoader';
import { MapView } from './map/MapView';
import { Timeline } from './ui/Timeline';
import { Charts } from './charts/Charts';
import { EventsPanel, ExportPanel, SettingsPanel, SummaryPanel } from './ui/Panels';
import { HudOverlay } from './ui/HudOverlay';
import { fmtBytes, fmtDate, FW_NAMES } from './ui/format';
import type { Flight } from './model/flight';
import { CloseIcon } from './ui/icons';
import exampleRoute from './assets/eksempel-flyrute.jpg';

type Tab = 'summary' | 'events' | 'export' | 'settings';

export default function App() {
  const loader = useLogLoader();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [tab, setTab] = useState<Tab>('summary');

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
      if (f) loader.openFile(f);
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
  const { flight, entries } = loader;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          FPV <span>Flightlogg</span>
        </div>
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
                Flytur {e.index + 1} · {fmtBytes(e.bytes)}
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
      {loader.busy && <div className="banner busy">{loader.busy}</div>}

      {!loader.fileName && <Landing onOpen={openPicker} />}

      {loader.fileName && !flight && entries.length > 1 && !loader.busy && (
        <FlightList entries={entries} onSelect={loader.select} />
      )}

      {flight && (
        <main className="workspace">
          <section className="main-col">
            <div className="viewport">
              {flight.gps ? <MapView flight={flight} /> : <NoGps flight={flight} />}
            </div>
            <Timeline flight={flight} />
            <Charts flight={flight} />
          </section>
          <aside className="side">
            <nav className="tabs">
              {(
                [
                  ['summary', 'Sammendrag'],
                  ['events', `Hendelser (${flight.events.length})`],
                  ['export', 'Eksport'],
                  ['settings', 'Innstillinger'],
                ] as [Tab, string][]
              ).map(([id, label]) => (
                <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>
                  {label}
                </button>
              ))}
            </nav>
            {tab === 'summary' && <SummaryPanel flight={flight} />}
            {tab === 'events' && <EventsPanel flight={flight} />}
            {tab === 'export' && <ExportPanel flight={flight} />}
            {tab === 'settings' && <SettingsPanel />}
          </aside>
        </main>
      )}

      {dragOver && <div className="drop-overlay">Slipp loggfila her</div>}
    </div>
  );
}

function Landing({ onOpen }: { onOpen: () => void }) {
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

function FlightList({ entries, onSelect }: { entries: ReturnType<typeof useLogLoader>['entries']; onSelect: (i: number) => void }) {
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
            <th>Størrelse</th>
            <th>GPS-felt</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.index} onClick={() => onSelect(e.index)} className={e.bytes < 4000 ? 'tiny' : ''}>
              <td>{e.index + 1}</td>
              <td>{fmtDate(e.logStartDatetime)}</td>
              <td>{e.craftName || '–'}</td>
              <td>
                {FW_NAMES[e.firmwareType]} {e.firmwareVersion}
              </td>
              <td>{fmtBytes(e.bytes)}</td>
              <td>{e.hasGpsFields ? 'ja' : 'nei'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">Svært små logger (gråtonet) er ofte bare arming uten flyging.</p>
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
