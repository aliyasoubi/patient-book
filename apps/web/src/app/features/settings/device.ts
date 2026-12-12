/** What a session list says about the browser behind a session. */
export interface DeviceInfo {
  /** "Chrome · Windows"; null when the User-Agent says nothing recognisable. */
  label: string | null;
  mobile: boolean;
}

// First match wins: Edge and Opera also say Chrome, Chrome also says Safari,
// iOS also says Mac OS X, and Android also says Linux.
const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/Edg(A|iOS)?\//, 'Edge'],
  [/OPR\//, 'Opera'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];
const SYSTEMS: readonly (readonly [RegExp, string])[] = [
  [/Windows/, 'Windows'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/CrOS/, 'ChromeOS'],
  [/Macintosh|Mac OS X/, 'macOS'],
  [/Linux/, 'Linux'],
];

const firstMatch = (ua: string, rules: typeof BROWSERS): string | null =>
  rules.find(([pattern]) => pattern.test(ua))?.[1] ?? null;

export function describeDevice(userAgent: string | null): DeviceInfo {
  const ua = userAgent ?? '';
  const parts = [firstMatch(ua, BROWSERS), firstMatch(ua, SYSTEMS)].filter(Boolean);
  return {
    label: parts.length ? parts.join(' · ') : null,
    mobile: /Mobi|Android|iPhone|iPad/.test(ua),
  };
}

/** An IPv4 address as people write it, not in its IPv6-mapped form. */
export const displayIp = (ip: string | null): string | null => ip?.replace(/^::ffff:/, '') ?? null;
