/** Name tables for modes, failsafe phases and disarm reasons (from Blackbox Explorer, GPL-3.0). */

// Box (switch) names by bit number, read from boxId_e in src/main/fc/rc_modes.h at each release tag.
// flightModeFlags and FLIGHT_MODE events hold rcModeActivationMask, i.e. bit n = box n.

/** Betaflight before 4.0 (from Blackbox Explorer) */
export const BF_BOXES_3 = [
  'ARM', 'ANGLE', 'HORIZON', 'MAG', 'BARO', 'GPSHOME', 'GPSHOLD', 'HEADFREE', 'PASSTHRU', 'RANGEFINDER',
  'FAILSAFE', 'GPSRESCUE', 'ANTIGRAVITY', 'HEADADJ', 'CAMSTAB', 'CAMTRIG', 'BEEPER', 'LEDMAX', 'LEDLOW',
  'LLIGHTS', 'CALIB', 'GOV', 'OSD', 'TELEMETRY', 'GTUNE', 'SERVO1', 'SERVO2', 'SERVO3', 'BLACKBOX', 'AIRMODE',
  '3D', 'FPVANGLEMIX',
];

/** Everything after the flight modes has the same order in every release since 4.0 */
const BF_TAIL = [
  'ANTIGRAVITY', 'HEADADJ', 'CAMSTAB', 'BEEPER', 'LEDLOW', 'CALIB', 'OSD', 'TELEMETRY', 'SERVO1', 'SERVO2',
  'SERVO3', 'BLACKBOX', 'AIRMODE', '3D', 'FPVANGLEMIX', 'BLACKBOXERASE', 'CAMERA1', 'CAMERA2', 'CAMERA3',
  'FLIPOVERAFTERCRASH', 'PREARM', 'BEEPGPSCOUNT', 'VTXPITMODE', 'PARALYZE',
];

/** Betaflight 4.0–4.5 (checked against 4.0.6, 4.1.7, 4.2.9, 4.3.0, 4.4.3 and 4.5.1) */
export const BF_BOXES_4 = ['ARM', 'ANGLE', 'HORIZON', 'MAG', 'HEADFREE', 'PASSTHRU', 'FAILSAFE', 'GPSRESCUE', ...BF_TAIL];

const BF_2025_MODES = ['ARM', 'ANGLE', 'HORIZON', 'MAG', 'ALTHOLD', 'HEADFREE', 'CHIRP', 'PASSTHRU', 'FAILSAFE', 'POSHOLD', 'GPSRESCUE'];

/** Betaflight 2025.12 */
export const BF_BOXES_2025_12 = [...BF_2025_MODES, ...BF_TAIL].slice(0, 32);

/** Betaflight 2026.6 and later: AUTOPILOT added */
export const BF_BOXES_2026_6 = [...BF_2025_MODES, 'AUTOPILOT', ...BF_TAIL].slice(0, 32);

/** INAV, unchanged from 2.6 to 9.1 for the first 32 boxes (KILLSWITCH was removed in 8.0) */
export const INAV_BOXES = [
  'ARM', 'ANGLE', 'HORIZON', 'NAV ALTHOLD', 'HEADING HOLD', 'HEADFREE', 'HEADADJ', 'CAMSTAB', 'NAV RTH', 'NAV POSHOLD',
  'MANUAL', 'BEEPER', 'LEDLOW', 'LLIGHTS', 'NAV LAUNCH', 'OSD', 'TELEMETRY', 'BLACKBOX', 'FAILSAFE', 'NAV WP', 'AIRMODE',
  'HOMERESET', 'GCS NAV', 'KILLSWITCH', 'SURFACE', 'FLAPERON', 'TURN ASSIST', 'AUTOTRIM', 'AUTOTUNE', 'CAMERA1', 'CAMERA2', 'CAMERA3',
];

/** INAV flightModeFlags_e: the modes that are really active, logged as activeFlightModeFlags since 8.0 */
export const INAV_ACTIVE_MODES = [
  'ANGLE', 'HORIZON', 'HEADING HOLD', 'NAV ALTHOLD', 'NAV RTH', 'NAV POSHOLD', 'HEADFREE', 'NAV LAUNCH', 'MANUAL', 'FAILSAFE',
  'AUTOTUNE', 'NAV WP', 'NAV COURSE HOLD', 'FLAPERON', 'TURN ASSIST', 'TURTLE', 'SOARING', 'ANGLEHOLD', 'NAV FW AUTOLAND', 'NAV SEND TO',
];

/** Boxes that are not interesting as flight events */
export const IGNORED_BOXES = new Set([
  'BEEPER', 'LEDMAX', 'LEDLOW', 'LLIGHTS', 'OSD', 'TELEMETRY', 'BLACKBOX', 'BLACKBOXERASE', 'CAMERA1',
  'CAMERA2', 'CAMERA3', 'VTXPITMODE', 'BEEPGPSCOUNT', 'VTXCONTROLDISABLE', 'PIDAUDIO', 'USER1', 'USER2',
  'USER3', 'USER4', 'BEEPERMUTE', 'CAMSTAB', 'CAMTRIG', 'SERVO1', 'SERVO2', 'SERVO3', 'STICKCOMMANDDISABLE',
  'MSPOVERRIDE', 'PREARM', 'READY', 'PARALYZE', 'HOMERESET',
]);

export const BF_DISARM_REASONS = [
  'arming deaktivert', 'failsafe', 'gass-timeout', 'stikker', 'bryter', 'krasjbeskyttelse',
  'runaway takeoff', 'GPS rescue', 'seriell kommando', 'landing', 'crashflip',
];

export const BF_FAILSAFE_PHASES = ['IDLE', 'RX_LOSS_DETECTED', 'LANDING', 'LANDED', 'RX_LOSS_MONITORING', 'RX_LOSS_RECOVERED', 'GPS_RESCUE', 'AUTOPILOT'];

export const INAV_FAILSAFE_PHASES = [
  'IDLE', 'RX_LOSS_DETECTED', 'RX_LOSS_IDLE', 'RETURN_TO_HOME', 'LANDING', 'LANDED', 'RX_LOSS_MONITORING',
  'RX_LOSS_RECOVERED',
];

export const INAV_DISARM_REASONS = [
  'ukjent', 'timeout', 'stikker', '3D-bryter', 'bryter', 'kill switch', 'failsafe', 'navigasjon', 'landing',
];
