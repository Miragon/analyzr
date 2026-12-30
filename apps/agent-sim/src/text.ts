/** Text helpers of the simulation agent's policies. */

export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

/** Control characters (tab and line breaks included) as spaces: texts stay one line. */
export function plain(text: string): string {
  return text.replace(/\p{Cc}/gu, ' ');
}

/** Lowercase, umlauts transliterated, punctuation and separators collapsed. */
export function normalizeLabel(label: string): string {
  return label
    .normalize('NFKC')
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** The words of a label, a name or an id (`ZahlungsdateiBank`: `zahlungsdatei`, `bank`), normalized. */
export function words(text: string): string[] {
  return normalizeLabel(text.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2'))
    .split(' ')
    .filter((w) => w !== '');
}

/** Characters of a model's name quoted in a German text. */
const QUOTED_CHARS = 60;

/** A model's name in German quotation marks, on one line, its own ones single, cut at {@link QUOTED_CHARS}. */
export function quoteDe(name: string): string {
  const inner = plain(name).replace(/\s+/g, ' ').trim().replace(/„/g, '‚').replace(/[“”]/g, '‘');
  return `„${clip(inner, QUOTED_CHARS)}“`;
}
