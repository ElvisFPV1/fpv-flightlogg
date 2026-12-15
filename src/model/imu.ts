/**
 * Attitude estimation from gyro + accelerometer, for logs without a logged attitude
 * (typical for Betaflight before 4.5 / without the ATTITUDE field).
 * Complementary filter ported from Betaflight Blackbox Explorer imu.js (GPL-3.0).
 */

const GYRO_CMPF_FACTOR = 600;
const INV_GYR_CMPF_FACTOR = 1 / (GYRO_CMPF_FACTOR + 1);

interface Vec {
  X: number;
  Y: number;
  Z: number;
}

function rotateVector(v: Vec, roll: number, pitch: number, yaw: number) {
  const { X, Y, Z } = v;
  const cosx = Math.cos(roll);
  const sinx = Math.sin(roll);
  const cosy = Math.cos(pitch);
  const siny = Math.sin(pitch);
  const cosz = Math.cos(yaw);
  const sinz = Math.sin(yaw);
  const coszcosx = cosz * cosx;
  const sinzcosx = sinz * cosx;
  const coszsinx = sinx * cosz;
  const sinzsinx = sinx * sinz;
  const m00 = cosz * cosy;
  const m01 = -cosy * sinz;
  const m02 = siny;
  const m10 = sinzcosx + coszsinx * siny;
  const m11 = coszcosx - sinzsinx * siny;
  const m12 = -sinx * cosy;
  const m20 = sinzsinx - coszcosx * siny;
  const m21 = coszsinx + sinzcosx * siny;
  const m22 = cosy * cosx;
  v.X = X * m00 + Y * m10 + Z * m20;
  v.Y = X * m01 + Y * m11 + Z * m21;
  v.Z = X * m02 + Y * m12 + Z * m22;
}

function normalize(v: Vec) {
  const len = Math.hypot(v.X, v.Y, v.Z);
  if (len !== 0) {
    v.X /= len;
    v.Y /= len;
    v.Z /= len;
  }
}

/**
 * Returns roll, pitch (degrees, roll right = +, nose up = +) and a gyro-integrated
 * yaw angle (degrees, unbounded, clockwise = +) that still needs aligning to north.
 */
export function estimateAttitude(
  timeUs: Float64Array,
  gyro: [Float64Array, Float64Array, Float64Array],
  acc: [Float64Array, Float64Array, Float64Array],
  acc1G: number,
): { roll: Float32Array; pitch: Float32Array; yawRel: Float32Array } {
  const n = timeUs.length;
  const roll = new Float32Array(n);
  const pitch = new Float32Array(n);
  const yawRel = new Float32Array(n);
  const est: Vec = { X: 0, Y: 0, Z: 0 };
  const estN: Vec = { X: 1, Y: 0, Z: 0 };
  const deg2radPerUs = (Math.PI / 180) * 1e-6;
  let prevT = -1;
  let prevHeading = 0;
  let yawAcc = 0;
  for (let i = 0; i < n; i++) {
    const dt = prevT < 0 ? 0 : Math.min(timeUs[i] - prevT, 50_000);
    prevT = timeUs[i];
    const s = dt * deg2radPerUs;
    const dR = gyro[0][i] * s;
    const dP = gyro[1][i] * s;
    const dY = gyro[2][i] * s;
    const ax = acc[0][i];
    const ay = acc[1][i];
    const az = acc[2][i];
    const accMag = ((ax * ax + ay * ay + az * az) * 100) / (acc1G * acc1G);
    rotateVector(est, dR, dP, dY);
    if (i === 0) {
      est.X = ax;
      est.Y = ay;
      est.Z = az;
    } else if (accMag > 72 && accMag < 133) {
      est.X = (est.X * GYRO_CMPF_FACTOR + ax) * INV_GYR_CMPF_FACTOR;
      est.Y = (est.Y * GYRO_CMPF_FACTOR + ay) * INV_GYR_CMPF_FACTOR;
      est.Z = (est.Z * GYRO_CMPF_FACTOR + az) * INV_GYR_CMPF_FACTOR;
    }
    const r = Math.atan2(est.Y, est.Z);
    const p = Math.atan2(-est.X, Math.sqrt(est.Y * est.Y + est.Z * est.Z));
    rotateVector(estN, dR, dP, dY);
    normalize(estN);
    // Tilt-compensated heading of the body x-axis
    const cr = Math.cos(r);
    const sr = Math.sin(r);
    const cp = Math.cos(p);
    const sp = Math.sin(p);
    const hx = estN.X * cp + estN.Y * sr * sp + estN.Z * sp * cr;
    const hy = estN.Y * cr - estN.Z * sr;
    const heading = Math.atan2(hy, hx);
    if (i > 0) {
      let d = heading - prevHeading;
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      yawAcc += d;
    }
    prevHeading = heading;
    roll[i] = (r * 180) / Math.PI;
    pitch[i] = (-p * 180) / Math.PI; // nose up = +
    yawRel[i] = (yawAcc * 180) / Math.PI;
  }
  return { roll, pitch, yawRel };
}
