/** File name check before a log is sent to the parser */
export const SUPPORTED_LOG_TEXT = '.bbl, .bfl, .txt, .csv, ArduPilot .bin, .tlog eller .rlog';

export function isSupportedLogName(name: string): boolean {
  return /\.(bbl|bfl|txt|csv|bin|tlog|rlog)$/i.test(name);
}
