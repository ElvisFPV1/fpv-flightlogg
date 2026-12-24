import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Flight } from '../model/flight';
import { findSeries } from '../model/sample';
import { fmtNum, fmtTime } from '../ui/format';
import { sampleRate } from './fft';
import { consumptionBySpeed, motorBalance, SPEED_STEP, type MotorBalance, type SpeedBin } from './insights';
import { NoiseHeatmap } from './NoiseHeatmap';
import { analyseNoise, MIN_RATE, type NoiseAnalysis } from './spectrum';
import { analyseSteps, type StepResponse } from './stepResponse';
import { XYChart } from './XYChart';

const AXES = ['Roll', 'Pitch', 'Yaw'];
/** Checked for colour vision deficiency against the panel colour (dataviz validator, all pairs) */
export const AXIS_COLORS = ['#c98500', '#3987e5', '#d55181'];

interface Result {
  flight: Flight;
  noise: NoiseAnalysis | null;
  steps: StepResponse[];
  motors: MotorBalance | null;
  speeds: SpeedBin[];
}

export default function AnalysisView({ flight }: { flight: Flight }) {
  const [result, setResult] = useState<Result | null>(null);
  useEffect(() => {
    // Let the browser paint first: this takes up to half a second on long logs
    const id = setTimeout(
      () => setResult({ flight, noise: analyseNoise(flight), steps: analyseSteps(flight), motors: motorBalance(flight), speeds: consumptionBySpeed(flight) }),
      30,
    );
    return () => clearTimeout(id);
  }, [flight]);
  if (!result || result.flight !== flight) return <div className="empty">Regner på flyturen …</div>;
  const { noise, steps, motors, speeds } = result;
  const rate = sampleRate(flight.time);
  const hasSetpoint = !!findSeries(flight, 'setpoint0');
  const missing: [string, string][] = [];
  if (!steps.length) {
    missing.push([
      'Step response',
      hasSetpoint ? 'for få tydelige stikkutslag, eller for lav loggrate.' : 'loggen mangler setpoint.',
    ]);
  }
  if (!noise) missing.push(['Gyrostøy', `krever minst ${MIN_RATE} målinger i sekundet. Denne loggen har ${fmtNum(rate, 0)}.`]);
  if (!motors && flight.craftKind === 'quad') missing.push(['Motorbalanse', 'loggen mangler motorverdier, eller fartøyet har knapt fløyet.']);
  if (!speeds.length) missing.push(['Forbruk etter fart', 'krever GPS, strømsensor og noen sekunder flyging i jevn høyde.']);
  return (
    <div className="analysis">
      {steps.length > 0 && <Steps steps={steps} />}
      {noise && <Spectrum noise={noise} />}
      {noise?.heat && (
        <Card
          title="Gyrostøy etter gass"
          note={`Striper som flytter seg mot høyre når gassen øker, kommer fra motorer og propeller. Loddrette striper er resonans i ramma. ${noise.heatSource === 'filtered' ? 'Målt etter filtrene.' : 'Målt før filtrene.'}`}
        >
          <NoiseHeatmap noise={noise} />
        </Card>
      )}
      {motors && <Motors m={motors} />}
      {speeds.length > 0 && <Speeds bins={speeds} />}
      {missing.length > 0 && (
        <div className="analysis-missing muted small">
          {missing.map(([k, why]) => (
            <p key={k}>
              <b>{k}:</b> {why}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function Card({ title, note, action, children }: { title: string; note: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      <header>
        <h3>{title}</h3>
        {action}
      </header>
      {children}
      <p className="muted small">{note}</p>
    </section>
  );
}

function Steps({ steps }: { steps: StepResponse[] }) {
  const series = useMemo(() => steps.map((s) => ({ label: AXES[s.axis], color: AXIS_COLORS[s.axis], values: s.y })), [steps]);
  const range = useMemo<[number, number]>(() => [0, Math.max(1.5, ...steps.map((s) => Math.ceil((1 + s.overshoot / 100) * 5 + 0.5) / 5))], [steps]);
  return (
    <Card
      title="Step response"
      note="Hvor raskt og presist fartøyet følger stikka, regnet ut fra hele flyturen. 1 er målet. Høyt oversving tyder på for mye P mot D, og treg stigning på for lite P eller mye filtrering."
    >
      <XYChart x={steps[0].t} series={series} xLabel="ms" yLabel="Gyro / setpoint" fmtX={(v) => fmtNum(v, 0, 'ms')} fmtY={(v) => fmtNum(v, 2)} yRange={range} reference={1} />
      <table className="mini">
        <thead>
          <tr>
            <th>Akse</th>
            <th>Halvveis etter</th>
            <th>Oversving</th>
            <th>Utslag brukt</th>
          </tr>
        </thead>
        <tbody>
          {steps.map((s) => (
            <tr key={s.axis}>
              <td>{AXES[s.axis]}</td>
              <td>{fmtNum(s.delayMs, 0, 'ms')}</td>
              <td>{fmtNum(s.overshoot, 0, '%')}</td>
              <td>{s.windows}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function Spectrum({ noise }: { noise: NoiseAnalysis }) {
  const hasRaw = noise.axes.every((a) => a.unfiltered);
  const [raw, setRaw] = useState(false);
  const useRaw = raw && hasRaw;
  const series = useMemo(() => noise.axes.map((a) => ({ label: AXES[a.axis], color: AXIS_COLORS[a.axis], values: useRaw ? a.unfiltered! : a.filtered })), [noise, useRaw]);
  // The same scale before and after the filters, so the difference shows
  const range = useMemo<[number, number]>(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const a of noise.axes) {
      for (const v of [a.filtered, a.unfiltered]) {
        for (let k = 1; v && k < v.length; k++) {
          lo = Math.min(lo, v[k]);
          hi = Math.max(hi, v[k]);
        }
      }
    }
    return [Math.max(-70, Math.floor(lo / 10) * 10), Math.ceil(hi / 10) * 10];
  }, [noise]);
  const peaks = noise.axes.filter((a) => a.peaks.length);
  return (
    <Card
      title="Gyrostøy"
      note={`${hasRaw ? '' : 'Loggen har bare gyro etter filtrene. '}Loggraten er ${fmtNum(noise.rate, 0)} målinger i sekundet, så støy over ${fmtNum(noise.rate / 2, 0, 'Hz')} synes ikke og kan dukke opp på feil frekvens.`}
      action={
        hasRaw && (
          <div className="seg small" role="group" aria-label="Gyrosignal">
            <button className={useRaw ? '' : 'active'} aria-pressed={!useRaw} onClick={() => setRaw(false)}>
              Etter filtre
            </button>
            <button className={useRaw ? 'active' : ''} aria-pressed={useRaw} onClick={() => setRaw(true)}>
              Før filtre
            </button>
          </div>
        )
      }
    >
      <XYChart x={noise.hz} series={series} xLabel="Hz" yLabel="dB" fmtX={(v) => fmtNum(v, 0, 'Hz')} fmtY={(v) => fmtNum(v, 0, 'dB')} yRange={range} />
      <p className="small peaks">
        {peaks.length
          ? peaks.map((a) => (
              <span key={a.axis}>
                {AXES[a.axis]}: topp ved {a.peaks.map((p) => fmtNum(p.hz, 0, 'Hz')).join(', ')}
              </span>
            ))
          : 'Ingen tydelige støytopper over 60 Hz.'}
      </p>
    </Card>
  );
}

function Motors({ m }: { m: MotorBalance }) {
  // Laid out as seen from above, front up
  const order = m.layout ? [...m.mean.keys()].sort((a, b) => Number(m.layout![b][1]) - Number(m.layout![a][1]) || Number(m.layout![a][0]) - Number(m.layout![b][0])) : [...m.mean.keys()];
  return (
    <Card
      title="Motorbalanse"
      note={`Snittpådrag mellom 10 og 85 % gass.${m.layout ? ' Sett ovenfra med fronten opp, for vanlig quad X.' : ''} Store forskjeller tyder på skjevt tyngdepunkt eller motorer som står skjevt.`}
    >
      <div className={`motors${m.layout ? ' x' : ''}`}>
        {order.map((k) => (
          <div key={k} className="motor">
            <span className="muted small">Motor {k + 1}</span>
            <span className="motor-v">{fmtNum(m.mean[k], 1, '%')}</span>
            <span className="bar">
              <i style={{ width: `${Math.min(100, Math.max(0, m.mean[k]))}%` }} />
            </span>
            <span className="muted small">på maks {fmtNum(m.maxed[k], 1, '%')} av tida</span>
          </div>
        ))}
      </div>
    </Card>
  );
}

function Speeds({ bins }: { bins: SpeedBin[] }) {
  const max = Math.max(...bins.map((b) => b.mAhPerKm));
  const best = bins.filter((b) => b.seconds >= 10).reduce<SpeedBin | null>((a, b) => (!a || b.mAhPerKm < a.mAhPerKm ? b : a), null);
  return (
    <Card
      title="Forbruk etter fart"
      note={`${best ? `Lengst rekkevidde rundt ${best.from}–${best.from + SPEED_STEP} km/t på denne turen (blant fartene med minst 10 sekunder). ` : ''}Bare jevn høyde er med. Farten er over bakken, så vind gjør utslag når turen går mest én vei.`}
    >
      <table className="speeds">
        <thead>
          <tr>
            <th>km/t</th>
            <th>mAh per km</th>
            <th>Strøm</th>
            <th>Tid</th>
          </tr>
        </thead>
        <tbody>
          {bins.map((b) => (
            <tr key={b.from} className={b === best ? 'best' : ''}>
              <td>
                {b.from}–{b.from + SPEED_STEP}
              </td>
              <td>
                <span className="bar">
                  <i style={{ width: `${(b.mAhPerKm / max) * 100}%` }} />
                </span>
                {fmtNum(b.mAhPerKm, 0)}
              </td>
              <td>{fmtNum(b.amps, 1, 'A')}</td>
              <td>{fmtTime(b.seconds, 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
