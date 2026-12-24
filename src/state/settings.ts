/** User settings persisted in localStorage (stays on this machine). */
import { useSyncExternalStore } from 'react';

export type BaseLayer = 'esri' | 'osm' | 'kartverket' | 'ion';
export type AltitudeSource = 'gpsRel' | 'gpsMsl' | 'baro';
export type ColorBy = 'speed' | 'altitude' | 'throttle' | 'vbat' | 'current' | 'rssi' | 'sats' | 'none';
export type CameraMode = 'free' | 'follow' | 'top' | 'fpv';
export type Buildings = 'off' | 'osm' | 'google';

export interface Settings {
  ionToken: string;
  baseLayer: BaseLayer;
  useTerrain: boolean;
  showLabels: boolean; // place/road names on top of aerial imagery
  buildings: Buildings;
  altitudeSource: AltitudeSource;
  altitudeOffset: number; // m, manual correction
  colorBy: ColorBy;
  cameraMode: CameraMode;
  fpvUptilt: number; // deg
  followDistance: number; // m
  showGroundTrack: boolean;
  /** Translucent wall from the route down to the ground */
  showCurtain: boolean;
  chartGroups: string[];
  /** What is shown under the timeline */
  lowerView: 'charts' | 'analysis';
  /** Keep opened logs in this browser for the list on the start page */
  keepRecent: boolean;
  /** Drone/plane chosen by the user, per craft (see model/craftKind.ts) */
  craftOverrides: Record<string, 'quad' | 'plane'>;
}

const DEFAULTS: Settings = {
  ionToken: '',
  baseLayer: 'esri',
  useTerrain: true,
  showLabels: false,
  buildings: 'off',
  altitudeSource: 'gpsRel',
  altitudeOffset: 0,
  colorBy: 'speed',
  cameraMode: 'free',
  fpvUptilt: 25,
  followDistance: 40,
  showGroundTrack: true,
  showCurtain: false,
  chartGroups: ['altitude', 'speed', 'throttle', 'battery'],
  lowerView: 'charts',
  keepRecent: true,
  craftOverrides: {},
};

const KEY = 'fpv-flightlogg-settings';

/** Cesium ion token baked into the published site at build time (empty in local builds). */
const rawBuiltin = (import.meta.env.VITE_CESIUM_ION_TOKEN as string | undefined)?.trim() ?? '';
// Cesium ion tokens are JWTs (three base64url parts, starting with "eyJ"); ignore anything else
export const BUILTIN_ION_TOKEN: string = /^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(rawBuiltin) ? rawBuiltin : '';

/** The user's own token if they entered one, otherwise the built-in one. */
export function ionTokenOf(s: Settings): string {
  return s.ionToken || BUILTIN_ION_TOKEN;
}

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    /* ignore */
  }
  return { ...DEFAULTS };
}

let current = load();
const listeners = new Set<() => void>();

export function getSettings() {
  return current;
}

export function updateSettings(patch: Partial<Settings>) {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function useSettings(): Settings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
