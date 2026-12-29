import { describe, expect, it } from 'vitest';

import { suggestedStepText } from '../src/open-question-labels.ts';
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

  it('is what the suggested step’s line shows between its own marks', () => {
    expect(suggestedStepText('Fördermittel')).toBe(
      'Vorschlag des Agenten für einen neuen Schritt: „Fördermittel“',
    );
    expect(suggestedStepText('„Forderungen“ verwalten')).toBe(
      'Vorschlag des Agenten für einen neuen Schritt: „‚Forderungen‘ verwalten“',
    );
  });
});
