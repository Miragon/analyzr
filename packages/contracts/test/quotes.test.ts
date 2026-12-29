import { describe, expect, it } from 'vitest';

import { innerQuotesDe } from '../src/quotes.ts';

describe('innerQuotesDe', () => {
  it('turns German quotation marks single, in pairs and alone', () => {
    expect(innerQuotesDe('Auftrag „Express“')).toBe('Auftrag ‚Express‘');
    expect(innerQuotesDe('„Eil“ und „Express“')).toBe('‚Eil‘ und ‚Express‘');
    // Closed the English way, or English altogether.
    expect(innerQuotesDe('„Eil” und “Express”')).toBe('‚Eil‘ und ‚Express‘');
    expect(innerQuotesDe('Zoll“ und „mehr')).toBe('Zoll‘ und ‚mehr');
    expect(innerQuotesDe('„a „b“ c“')).toBe('‚a ‚b‘ c‘');
  });

  it('leaves everything else as it is', () => {
    for (const text of ['', 'Auftrag', '"Express" \\ ‚Eil‘', '19” breit', '»Eil« & <b>'])
      expect(innerQuotesDe(text)).toBe(text);
  });
});
