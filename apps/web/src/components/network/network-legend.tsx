import type { NetworkEdgeType } from '@analyzr/client';

import { RELATION_STATUSES } from '@/lib/labels';
import { edgeTypeLabel } from '@/lib/network';

import { LINE_DASH, THIN_TYPES, edgeGlyphs, pathOf, type Glyph } from './edge-style';

/**
 * The body of the map's „Legende“ (M5 §4.3): line ends, line styles, the overlays. A chunk of its
 * own that `NetworkLegend` loads when it is first opened (S6), so it is outside what opening the
 * map loads; it shares the canvas' glyphs (`edge-style.ts`), which the map has loaded already.
 */

const LINE_ENDS: { type: NetworkEdgeType; text: string }[] = [
  { type: 'call', text: 'gefüllter Pfeil' },
  { type: 'message', text: 'offener Pfeil ab einem kleinen Kreis' },
  { type: 'signal', text: 'hohler Pfeil' },
  { type: 'trigger', text: 'Punkt' },
  { type: 'manual', text: 'Querstrich' },
  { type: 'flow', text: 'dünner offener Pfeil' },
];
const LINE_STYLES = [
  { label: RELATION_STATUSES.accepted.label, text: 'durchgezogen', dash: LINE_DASH.accepted },
  { label: RELATION_STATUSES.proposed.label, text: 'gestrichelt', dash: LINE_DASH.proposed },
  { label: RELATION_STATUSES.held.label, text: 'gepunktet', dash: LINE_DASH.held },
];

/** A glyph of the canvas (`edge-style.ts`) in the text's colour, the hollow one on the paper. */
function GlyphShape({ glyph }: { glyph: Glyph }) {
  const fill =
    glyph.paint === 'solid' ? 'currentColor' : glyph.paint === 'stroke' ? 'none' : undefined;
  const className = glyph.paint === 'hollow' ? 'fill-background' : undefined;
  return glyph.shape === 'circle' ? (
    <circle cx={glyph.cx} cy={glyph.cy} r={glyph.r} fill={fill} className={className} />
  ) : (
    <path d={glyph.d} fill={fill} className={className} />
  );
}

/** The line end of `type` as the canvas draws it, on a short line. */
function LineEndSwatch({ type }: { type: NetworkEdgeType }) {
  const glyphs = edgeGlyphs(type, [
    { x: 2, y: 7 },
    { x: 34, y: 7 },
  ]);
  if (glyphs === null) return null;
  return (
    <svg
      width="36"
      height="14"
      aria-hidden
      className="shrink-0 text-muted-foreground"
      stroke="currentColor"
      strokeWidth={THIN_TYPES.has(type) ? 1 : 1.5}
      strokeLinejoin="round"
    >
      <path d={pathOf(glyphs.line)} fill="none" />
      {glyphs.start ? <GlyphShape glyph={glyphs.start} /> : null}
      <GlyphShape glyph={glyphs.end} />
    </svg>
  );
}

/**
 * The legend's lists and its text on the overlays and, where the map offers „Schritt“ (`steps`: a
 * project with a value chain), on what a step dims (S6).
 */
export function LegendBody({ steps }: { steps: boolean }) {
  return (
    <>
      <ul className="flex flex-col gap-1">
        {LINE_ENDS.map(({ type, text }) => (
          <li key={type} className="flex items-center gap-1.5">
            <LineEndSwatch type={type} />
            <span className="font-medium">{edgeTypeLabel(type)}</span>
            <span className="text-muted-foreground">{text}</span>
          </li>
        ))}
      </ul>
      <ul className="flex flex-col gap-1">
        {LINE_STYLES.map(({ label, text, dash }) => (
          <li key={label} className="flex items-center gap-1.5">
            <svg width="28" height="8" aria-hidden className="text-muted-foreground">
              <line
                x1="0"
                y1="4"
                x2="28"
                y2="4"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeDasharray={dash ?? undefined}
              />
            </svg>
            <span className="font-medium">{label}</span>
            <span className="text-muted-foreground">{text}</span>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground">
        „2×“: mehrere Relationen auf einer Linie. „2 offen“ oder eine Zahl rechts im Kasten: offene
        Enden eines Prozesses. Kräftig blau: die Auswahl. Blau gestrichelt umrandet: ein Treffer der
        Suche; eine blaue Linie: eine Verbindung, deren Nachricht oder Signal die Suche findet.
        Abgelehnte Relationen zeigt nur die Liste. Bei „Was betrifft eine Änderung?“ und „Wovon
        hängt der Prozess ab?“ steht rechts im Kasten statt der offenen Enden der Abstand, in einem
        blauen Feld; blau umrandet, was gilt, blau hinterlegt, was nur über offene Relationen
        erreicht wird; dunkle Linien: worüber. Ein gefundener Weg: ebenso umrandet oder hinterlegt,
        dunkle Linien, „Ziel“ im Kasten des Ziels.
        {steps
          ? ' Mit einem „Schritt“ ist blass, was nicht auf ihm liegt und kein Treffer der Suche ist, solange nichts gewählt ist.'
          : null}
      </p>
    </>
  );
}
