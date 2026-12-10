/**
 * Failed writes in German (UX-SIMPLIFICATION.md §3.13 item 7, UX1): every
 * `ProblemCode` of the contracts has a German sentence, never the English
 * title; a known `reason` says more than its code; the title and the
 * server's detail stay behind „Technische Details“ in toasts and alerts.
 */
import { PROBLEMS, ProblemCode } from '@analyzr/contracts';
import { OPEN_QUESTION_ACTION_LABELS } from '@analyzr/contracts/open-question-labels';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ErrorText } from '../src/components/error-text';
import { Toaster } from '../src/components/toaster';
import {
  ApiError,
  DEMO_READONLY_MESSAGE,
  errorDetail,
  errorMessage,
  errorOffersWithdrawAll,
  withdrawalRemedy,
} from '../src/lib/api';
import {
  PARSE_LIMIT_STEP_TEXTS,
  PROBLEM_REASON_TEXTS,
  PROBLEM_TEXTS,
  WITHDRAW_ALL_INSTEAD,
  WITHDRAW_ALL_LABEL,
  offersWithdrawAll,
  withdrawalOffersWithdrawAll,
} from '../src/lib/problem-texts';
import { toast } from '../src/lib/toast';

const problem = (code: ProblemCode, extra: Record<string, unknown> = {}) =>
  new ApiError(
    {
      type: `urn:analyzr:problem:${code}`,
      title: PROBLEMS[code].title,
      status: PROBLEMS[code].status,
      code,
      detail: 'the server says why',
      ...extra,
    },
    PROBLEMS[code].status,
  );

describe('German problem texts', () => {
  it('has a German sentence for every ProblemCode, none the English title', () => {
    for (const code of ProblemCode.options) {
      const text = PROBLEM_TEXTS[code];
      expect(text, code).toMatch(/^[A-ZÄÖÜ].*\.$/);
      expect(text, code).not.toContain(PROBLEMS[code].title);
      expect(errorMessage(problem(code)), code).toBe(text);
    }
    expect(Object.keys(PROBLEM_TEXTS).sort()).toEqual([...ProblemCode.options].sort());
  });

  it('says the known reasons before the code, and the code for an unknown one', () => {
    expect(errorMessage(problem('validation-failed', { reason: 'rationale-required' }))).toBe(
      'Dafür braucht es eine Begründung.',
    );
    expect(errorMessage(problem('validation-failed', { reason: 'unknown-step' }))).toBe(
      PROBLEM_REASON_TEXTS['unknown-step'],
    );
    expect(errorMessage(problem('validation-failed', { reason: 'something-new' }))).toBe(
      PROBLEM_TEXTS['validation-failed'],
    );
    // an amendment or a save past the server's parse limits
    expect(errorMessage(problem('bpmn-invalid', { reason: 'too-complex' }))).toBe(
      'Das Modell braucht zum Lesen mehr Rechenzeit oder Speicher, als analyzr einer Datei gibt. Importier eine korrigierte Fassung des Modells.',
    );
    expect(errorMessage(problem('bpmn-invalid', { reason: 'budget-exhausted' }))).toBe(
      'Diese Anfrage hat die Rechenzeit aufgebraucht, die analyzr zum Lesen von BPMN gibt. Verteil die Arbeit auf mehrere Anfragen, etwa die Dateien auf mehrere Importe.',
    );
  });

  it('says why the library refuses a model, wherever the server reads it, never just „kein gültiges BPMN“', () => {
    // every code of `BpmnInputError` the server answers as 422 `bpmn-invalid` with `reason`
    // (an upload, an import's file, an amendment reading the stored file again)
    for (const reason of [
      'too-complex',
      'budget-exhausted',
      'server-busy',
      'too-many-elements',
      'not-xml',
      'not-bpmn',
      'doctype-forbidden',
      'entity-forbidden',
      'invalid-model-key',
    ]) {
      const text = errorMessage(problem('bpmn-invalid', { reason }));
      expect(text, reason).toBe(PROBLEM_REASON_TEXTS[reason]);
      expect(text, reason).toMatch(/^[A-ZÄÖÜ].*\.$/);
      expect(text, reason).not.toBe(PROBLEM_TEXTS['bpmn-invalid']);
    }
    expect(errorMessage(problem('bpmn-invalid', { reason: 'too-many-elements' }))).toBe(
      'Das Modell hat mehr als 50.000 XML-Elemente (Verweise in Attributen mitgezählt). Teile es auf mehrere Dateien auf und importier sie.',
    );
  });

  it('names the remedy for a parse past a limit by the step the server refused', () => {
    const say = (reason: string, step?: string) =>
      errorMessage(problem('bpmn-invalid', { reason, ...(step ? { step } : {}) }));
    // a busy server: try again later, whatever was being read
    for (const step of [undefined, 'read-upload', 'read-stored', 'apply-amendments']) {
      expect(say('server-busy', step), step).toBe(
        'Der Server ist gerade ausgelastet und hat das Modell nicht rechtzeitig gelesen. Versuch es später noch einmal.',
      );
    }
    expect(say('too-complex', 'read-upload')).toBe(
      'Die Datei braucht zum Lesen mehr Rechenzeit oder Speicher, als analyzr einer Datei gibt. Exportier das Modell erneut oder teile es auf mehrere Dateien auf.',
    );
    expect(say('too-complex', 'read-stored')).toBe(
      'Die gespeicherte Datei dieses Modells lässt sich nicht mehr für Ergänzungen lesen: Das braucht mehr Rechenzeit oder Speicher, als analyzr einer Datei gibt. Importier eine korrigierte Fassung des Modells.',
    );
    expect(say('too-complex', 'apply-amendments')).toBe(
      'Die Ergänzungen dieses Modells lassen sich nicht auf seine Datei anwenden: Das braucht mehr Rechenzeit oder Speicher, als analyzr einer Datei gibt. Importier eine korrigierte Fassung des Modells, oder nimm seine Ergänzungen mit „Alle Ergänzungen dieses Modells zurücknehmen“ auf einmal zurück; dafür muss analyzr die Datei nicht lesen.',
    );
    for (const reason of ['too-complex', 'budget-exhausted'] as const) {
      const texts = PARSE_LIMIT_STEP_TEXTS[reason];
      expect(new Set(Object.values(texts)).size, reason).toBe(3);
      for (const [step, text] of Object.entries(texts)) {
        expect(say(reason, step), `${reason} ${step}`).toBe(text);
        expect(text, `${reason} ${step}`).toMatch(/^[A-ZÄÖÜ].*\.$/);
        // one amendment of one model: fewer at once does not help
        expect(text, `${reason} ${step}`).not.toMatch(/weniger auf einmal/);
        // „…“ quotes only
        expect(text, `${reason} ${step}`).not.toMatch(/["']/);
      }
      // no step, or one this web does not know: the reason's own sentence
      expect(say(reason)).toBe(PROBLEM_REASON_TEXTS[reason]);
      expect(say(reason, 'something-new')).toBe(PROBLEM_REASON_TEXTS[reason]);
      // the same work is refused again however late: never „später“, at any step or none
      for (const step of [undefined, 'something-new', ...Object.keys(texts)]) {
        expect(say(reason, step), `${reason} ${step}`).not.toMatch(/später|noch einmal/);
      }
    }
    // a request's budget is spent by many files at once, never by one: less at once, at every
    // step, neither a corrected import nor withdrawing the amendments
    expect(say('budget-exhausted', 'apply-amendments')).toBe(
      'Diese Anfrage hat die Rechenzeit aufgebraucht, die analyzr zum Lesen von BPMN gibt, bevor die Ergänzungen dieses Modells angewendet waren. Verteil die Arbeit auf mehrere Anfragen, etwa die Dateien auf mehrere Importe.',
    );
    for (const text of Object.values(PARSE_LIMIT_STEP_TEXTS['budget-exhausted'])) {
      expect(text).toMatch(/Verteil die (Arbeit|Dateien) auf mehrere/);
      expect(text).not.toMatch(/Ergänzungen dieses Modells zurücknehmen|korrigierte Fassung/);
    }
    // the step picks nothing for another reason
    expect(say('not-xml', 'read-stored')).toBe(PROBLEM_REASON_TEXTS['not-xml']);
  });

  it('offers „Alle Ergänzungen dieses Modells zurücknehmen“ only where the model’s amendments did not apply (Knopf beim Fehler)', () => {
    // the label the hints name is the open question's action, which the button repeats
    expect(WITHDRAW_ALL_LABEL).toBe(OPEN_QUESTION_ACTION_LABELS.withdrawAllAmendments);
    const p = (reason: string, step?: string) => ({
      type: 'urn:analyzr:problem:bpmn-invalid',
      title: 'BPMN invalid',
      status: 422,
      code: 'bpmn-invalid',
      reason,
      ...(step ? { step } : {}),
    });
    for (const reason of ['too-complex', 'too-many-elements', 'not-xml']) {
      expect(offersWithdrawAll(p(reason, 'apply-amendments')), reason).toBe(true);
      expect(errorOffersWithdrawAll(problem('bpmn-invalid', p(reason, 'apply-amendments')))).toBe(
        true,
      );
      // the file itself, or the stored file: withdrawing the amendments does not help
      for (const step of [undefined, 'read-upload', 'read-stored', 'something-new']) {
        expect(offersWithdrawAll(p(reason, step)), `${reason} ${step}`).toBe(false);
      }
      // one amendment's withdrawal read the stored file for the others: withdrawing all of
      // them at once does not read it, so there it helps (the withdrawal's own text names it)
      for (const step of ['apply-amendments', 'read-stored']) {
        expect(withdrawalOffersWithdrawAll(p(reason, step)), `${reason} ${step}`).toBe(true);
        const error = problem('bpmn-invalid', p(reason, step));
        expect(errorOffersWithdrawAll(error, { withdrawal: true }), `${reason} ${step}`).toBe(true);
        expect(withdrawalRemedy(error), `${reason} ${step}`).toBe(
          step === 'read-stored' ? WITHDRAW_ALL_INSTEAD : undefined,
        );
      }
      for (const step of [undefined, 'read-upload', 'something-new']) {
        expect(withdrawalOffersWithdrawAll(p(reason, step)), `${reason} ${step}`).toBe(false);
      }
    }
    // a busy server refuses nothing for good: later, not the amendments; a request's budget is
    // spent by many files at once, never by one: fewer files in one import
    for (const reason of ['server-busy', 'budget-exhausted']) {
      for (const step of ['apply-amendments', 'read-stored']) {
        expect(offersWithdrawAll(p(reason, step)), `${reason} ${step}`).toBe(false);
        expect(withdrawalOffersWithdrawAll(p(reason, step)), `${reason} ${step}`).toBe(false);
        expect(withdrawalRemedy(problem('bpmn-invalid', p(reason, step)))).toBeUndefined();
      }
    }
    expect(offersWithdrawAll({ ...p('too-complex', 'apply-amendments'), code: 'internal' })).toBe(
      false,
    );
    expect(offersWithdrawAll(null)).toBe(false);
    expect(errorOffersWithdrawAll(new Error('Der analyzr-Server ist nicht erreichbar.'))).toBe(
      false,
    );
    // every text that names the action names it by its label
    for (const text of [
      PARSE_LIMIT_STEP_TEXTS['too-complex']['apply-amendments'],
      WITHDRAW_ALL_INSTEAD,
    ])
      expect(text).toContain(`„${WITHDRAW_ALL_LABEL}“`);
  });

  it('says the limit per caller and a full parse queue with „du“, and that nothing was saved (owner decision 39)', () => {
    const tooMany = errorMessage(
      problem('too-many-requests', { reason: 'caller-limit', limit: 3 }),
    );
    expect(tooMany).toBe(PROBLEM_TEXTS['too-many-requests']);
    expect(tooMany).toMatch(/^Gerade laufen schon so viele Anfragen von dir/);
    // blind review 17: the page's own requests count too (the amend form's field loads), so the
    // sentence blames no other tab or the CLI alone
    expect(tooMany).toContain('die dieser Seite zählen mit');
    expect(tooMany).not.toMatch(/anderen Tab|CLI/);
    const full = errorMessage(problem('server-busy', { reason: 'parse-queue-full' }));
    expect(full).toBe(PROBLEM_REASON_TEXTS['parse-queue-full']);
    expect(full).toContain('Gespeichert ist nichts.');
    expect(tooMany).toContain('Geändert ist nichts.');
    // a read that found the model changed every time (blind review 17)
    const changing = errorMessage(problem('server-busy', { reason: 'model-changing' }));
    expect(changing).toBe(PROBLEM_REASON_TEXTS['model-changing']);
    expect(changing).toMatch(/immer wieder geändert/);
    // the candidate pass's 503 keeps its own sentence
    expect(errorMessage(problem('server-busy'))).toBe(PROBLEM_TEXTS['server-busy']);
  });

  it('keeps the plan’s sentences for 409 and 412 and the demo’s refusal', () => {
    expect(errorMessage(problem('precondition-failed'))).toBe(
      'Inzwischen hat sich etwas geändert. Lade neu und prüf den neuen Stand.',
    );
    expect(errorMessage(problem('conflict'))).toContain(
      'Das passt nicht mehr zum aktuellen Stand.',
    );
    expect(errorMessage(problem('demo-readonly'))).toBe(DEMO_READONLY_MESSAGE);
  });

  it('gives the technical detail as title, status and the server’s detail', () => {
    expect(errorDetail(problem('conflict'))).toBe('Conflict (409): the server says why');
    expect(errorDetail(new Error('Der analyzr-Server ist nicht erreichbar.'))).toBeUndefined();
    expect(errorMessage(new Error('Der analyzr-Server ist nicht erreichbar.'))).toBe(
      'Der analyzr-Server ist nicht erreichbar.',
    );
  });

  it('shows the detail behind a closed „Technische Details“ in an alert', async () => {
    render(<ErrorText error={problem('precondition-failed')} />);
    expect(screen.getByText(PROBLEM_TEXTS['precondition-failed'])).toBeTruthy();
    const details = screen.getByTestId('technical-details');
    expect(details.hasAttribute('open')).toBe(false);
    await userEvent.setup().click(within(details).getByText('Technische Details'));
    expect(details.textContent).toContain('Precondition failed (412): the server says why');
  });

  it('shows it in a danger toast too', async () => {
    render(<Toaster />);
    act(() =>
      toast({
        tone: 'danger',
        title: 'Nicht gespeichert',
        description: errorMessage(problem('conflict')),
        error: problem('conflict'),
      }),
    );
    const item = await screen.findByTestId('toast');
    expect(item.textContent).toContain(PROBLEM_TEXTS.conflict);
    expect(within(item).getByTestId('technical-details').textContent).toContain(
      'Conflict (409): the server says why',
    );
  });
});
