import type { Flight } from '../model/flight';
import { hasBaro } from '../model/sample';
import { updateSettings, useSettings, type AltitudeSource, type CameraMode, type ColorBy } from '../state/settings';

const CAMERAS: { id: CameraMode; label: string }[] = [
  { id: 'free', label: 'Fritt' },
  { id: 'follow', label: 'Følg' },
  { id: 'top', label: 'Ovenfra' },
  { id: 'fpv', label: 'FPV' },
];

export function MapToolbar({ flight, onZoomRoute, onAlignTerrain }: { flight: Flight; onZoomRoute: () => void; onAlignTerrain: () => void }) {
  const s = useSettings();
  const baro = hasBaro(flight);
  return (
    <div className="map-toolbar">
      <div className="seg" role="group" aria-label="Kamera">
        {CAMERAS.map((c) => (
          <button key={c.id} className={s.cameraMode === c.id ? 'active' : ''} onClick={() => updateSettings({ cameraMode: c.id })}>
            {c.label}
          </button>
        ))}
      </div>
      {s.cameraMode === 'free' && (
        <button className="ghost" onClick={onZoomRoute} title="Vis hele ruta">
          Hele ruta
        </button>
      )}
      <label className="tb-field">
        Farge
        <select value={s.colorBy} onChange={(e) => updateSettings({ colorBy: e.target.value as ColorBy })}>
          <option value="speed">Fart</option>
          <option value="altitude">Høyde</option>
          <option value="throttle">Gass</option>
          <option value="vbat">Batterispenning</option>
          <option value="rssi">RSSI / link</option>
          <option value="none">Ingen</option>
        </select>
      </label>
      <label className="tb-field">
        Høyde
        <select value={s.altitudeSource} onChange={(e) => updateSettings({ altitudeSource: e.target.value as AltitudeSource })}>
          <option value="gpsRel">GPS, over hjem</option>
          <option value="baro" disabled={!baro}>
            Barometer{baro ? '' : ' (ikke logget)'}
          </option>
          <option value="gpsMsl">GPS, rå (moh.)</option>
        </select>
      </label>
      <label className="tb-field" title="Manuell høydejustering mot terrenget">
        Juster
        <input
          type="number"
          step={1}
          value={s.altitudeOffset}
          onChange={(e) => updateSettings({ altitudeOffset: Number(e.target.value) || 0 })}
          style={{ width: 64 }}
        />
        m
      </label>
      <button className="ghost" onClick={onAlignTerrain} title="Sett justering slik at starten ligger på bakken">
        Mot terreng
      </button>
    </div>
  );
}
