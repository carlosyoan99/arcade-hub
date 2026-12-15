/** Paleta compartida de la nueva estética arcade (solo constantes, sin DOM). */

export const ARCADE_PALETTE = {
  bg: '#0f172a',
  panel: '#090d16',
  ink: '#f0f2fa',
  muted: '#94a3b8',
  line: '#1e293b',
  accent: '#ecc94b',
  accentSoft: '#1e293b',
  primary: '#4ade80',
  primaryDark: '#16a34a',
  points: '#facc15',
  sky: '#38bdf8',
  rose: '#fb7185',
  fuchsia: '#e879f9',
  cyan: '#22d3ee',
  danger: '#ef4444',
  white: '#ffffff',
} as const;

export type ArcadeColor = (typeof ARCADE_PALETTE)[keyof typeof ARCADE_PALETTE];
