import type { ProblemCode } from '@analyzr/client';
import type { BpmnRefusalStep } from '@analyzr/contracts';

import { BPMN_REFUSAL_STEPS } from './limits';

/**
 * Failed writes in German (UX-SIMPLIFICATION.md §3.13 item 7): the problems'
 * titles in `packages/contracts/src/problem.ts` are English („Conflict“,
 * „Precondition failed“), so every screen said them. One plain sentence per
 * `ProblemCode` (a `Record`, so a new code fails to compile here and in
 * `test/problem-texts.test.ts`), and per `reason` where the server sends one
 * as a member of the problem; the original title and detail stay behind
 * „Technische Details“ (`errorDetail` in `lib/api.ts`).
 */
export const PROBLEM_TEXTS: Record<ProblemCode, string> = {
  'validation-failed': 'Die Eingabe passt so nicht. Prüf sie und versuch es noch einmal.',
  'bpmn-invalid': 'Die Datei ist kein gültiges BPMN.',
  unauthorized: 'Die Anmeldung ist abgelaufen. Lade die Seite neu.',
  'insufficient-scope': 'Dafür fehlt die Berechtigung.',
  forbidden: 'Das darfst du in diesem Projekt nicht.',
  'human-decision-required': 'Das entscheidet nur ein Mensch.',
  'demo-readonly': 'Das ist eine Demo: Hier kannst du nichts ändern.',
  'not-found': 'Das gibt es nicht mehr. Lade die Seite neu.',
  'method-not-allowed': 'Das geht an dieser Stelle nicht.',
  conflict: 'Das passt nicht mehr zum aktuellen Stand. Lade neu und prüf den neuen Stand.',
  'precondition-failed': 'Inzwischen hat sich etwas geändert. Lade neu und prüf den neuen Stand.',
  'precondition-required':
    'Es fehlt, auf welchen Stand sich die Änderung bezieht. Lade neu und versuch es noch einmal.',
  'revision-conflict':
    'Inzwischen hat jemand eine neuere Fassung gespeichert. Lade neu und prüf den neuen Stand.',
  'value-chain-invalid': 'So ist die Wertschöpfungskette nicht gültig.',
  'value-chain-unsupported-version': 'Diese Fassung des Kettenformats kennt analyzr nicht.',
  'lease-lost': 'Die Reservierung des Agenten ist abgelaufen.',
  'task-cancelled': 'Die Aufgabe ist inzwischen abgebrochen.',
  'already-submitted': 'Die Aufgabe ist schon abgegeben.',
  'wrong-task-kind': 'Das passt nicht zu dieser Art von Aufgabe.',
  'payload-too-large': 'Das ist zu groß für eine Anfrage.',
  'unsupported-media-type': 'Dieses Format nimmt analyzr nicht an.',
  // 429 (owner decision 39): the caller already has as many parse-heavy requests in flight as it
  // may (this page's own, other tabs' and the CLI's count together); nothing was done
  'too-many-requests':
    'Gerade laufen schon so viele Anfragen von dir, die Modelle oder die Wertschöpfungskette lesen oder speichern, wie analyzr gleichzeitig annimmt; die dieser Seite zählen mit. Geändert ist nichts. Warte, bis eine davon fertig ist, und versuch es dann noch einmal.',
  // 503 (blind review 14): the head's candidate pass, which the open questions and the claim
  // inputs rest on, was not computed in time; nothing was written.
  'server-busy':
    'Der Server ist gerade ausgelastet und hat nicht rechtzeitig berechnet, welche Verbindungen zwischen den Modellen möglich sind; darauf beruht diese Änderung. Gespeichert ist nichts. Versuch es in ein paar Sekunden noch einmal.',
  internal: 'Auf dem Server ist etwas schiefgegangen. Versuch es später noch einmal.',
  'not-implemented': 'Das kann analyzr noch nicht.',
};

/**
 * The `reason` members the server adds to a problem (`DomainError` extras),
 * where a sentence says more than the code: chosen before the code's text.
 */
export const PROBLEM_REASON_TEXTS: Readonly<Record<string, string>> = {
  'rationale-required': 'Dafür braucht es eine Begründung.',
  'unknown-step': 'Diesen Schritt gibt es auf der Wertschöpfungskette nicht mehr.',
  'unknown-process': 'Diesen Prozess gibt es nicht mehr.',
  'unknown-ref': 'Dieses Element gibt es im aktuellen Stand nicht mehr.',
  'same-step': 'Der Prozess steht schon auf diesem Schritt.',
  'same-process': 'Beide Enden liegen im selben Prozess.',
  'invalid-manifest': 'Die Datei analyzr-import.json passt nicht zum Import.',
  'amendment-not-applicable': 'Die Ergänzung passt nicht mehr zum aktuellen Stand des Modells.',
  // 422 `bpmn-invalid`: why `@analyzr/bpmn-facts` or the server's parse pool refuses a model's
  // file, at an upload or where an amendment reads the stored file again; `too-complex` and
  // `budget-exhausted` by the step that was refused in `PARSE_LIMIT_STEP_TEXTS`, these where a
  // problem names none. Only `server-busy` passes by itself: a file's limits and a request's
  // budget refuse the same work again, so their remedy is less work, never „später“
  'too-complex':
    'Das Modell braucht zum Lesen mehr Rechenzeit oder Speicher, als analyzr einer Datei gibt. Importier eine korrigierte Fassung des Modells.',
  'budget-exhausted':
    'Diese Anfrage hat die Rechenzeit aufgebraucht, die analyzr zum Lesen von BPMN gibt. Verteil die Arbeit auf mehrere Anfragen, etwa die Dateien auf mehrere Importe.',
  'server-busy':
    'Der Server ist gerade ausgelastet und hat das Modell nicht rechtzeitig gelesen. Versuch es später noch einmal.',
  // 503 `server-busy` (owner decision 39): the server's queue of BPMN to read is full
  'parse-queue-full':
    'Der Server liest gerade so viele Modelle, dass er keine weiteren annimmt. Gespeichert ist nichts. Versuch es in ein paar Sekunden noch einmal.',
  // 503 `server-busy` (owner decision 39, blind review 17): a read found the model changed every
  // time it read it again
  'model-changing':
    'Das Modell wurde gerade immer wieder geändert, während analyzr es las. Geändert ist dadurch nichts. Versuch es in ein paar Sekunden noch einmal.',
  'too-many-elements':
    'Das Modell hat mehr als 50.000 XML-Elemente (Verweise in Attributen mitgezählt). Teile es auf mehrere Dateien auf und importier sie.',
  'not-xml':
    'Die Datei des Modells ist kein XML, das analyzr lesen kann. Exportier das Modell erneut und importier es.',
  'not-bpmn': 'Die Datei enthält kein BPMN-2.0-Modell.',
  'doctype-forbidden':
    'Die Datei enthält eine DOCTYPE- oder ENTITY-Angabe; solche Dateien liest analyzr aus Sicherheitsgründen nicht. Entferne die Angabe und importier die Datei erneut.',
  'entity-forbidden':
    'Die Datei enthält eine DOCTYPE- oder ENTITY-Angabe; solche Dateien liest analyzr aus Sicherheitsgründen nicht. Entferne die Angabe und importier die Datei erneut.',
  'invalid-model-key': 'Aus dem Pfad ergibt sich kein gültiger Kurzname.',
};

/**
 * The action that withdraws every live amendment of a model at once (route
 * `withdrawModelAmendments`, which parses nothing): the label of the
 * open question's action (`OPEN_QUESTION_ACTION_LABELS.withdrawAllAmendments`
 * in the contracts, which this module of the entry does not load; a test
 * keeps both the same), of the button next to a refusal it ends
 * (`WithdrawAllOffer`) and of its confirmation, and what the hints name.
 */
export const WITHDRAW_ALL_LABEL = 'Alle Ergänzungen dieses Modells zurücknehmen';

/**
 * The remedy for a parse past a limit depends on what the server was reading
 * (the problem's `step`, `BPMN_REFUSAL_STEPS`): an upload is exported again
 * or split, a stored file a corrected import replaces, and amendments that
 * no longer fit can all be withdrawn at once, which reads nothing. A
 * request's budget is spent by many files at once, never by one (the
 * server's limits of one file are far below it): less at once is its
 * remedy at every step.
 */
const ALL_WITHDRAWN = `Importier eine korrigierte Fassung des Modells, oder nimm seine Ergänzungen mit „${WITHDRAW_ALL_LABEL}“ auf einmal zurück; dafür muss analyzr die Datei nicht lesen.`;

/**
 * What a refusal of one amendment's withdrawal at `read-stored` adds where
 * {@link withdrawalOffersWithdrawAll}: the stored file was read for the
 * amendments that stay, which withdrawing all of them at once does not
 * need; the step's own text names a corrected import only.
 */
export const WITHDRAW_ALL_INSTEAD = `Oder nimm alle Ergänzungen dieses Modells mit „${WITHDRAW_ALL_LABEL}“ auf einmal zurück; dafür muss analyzr die Datei nicht lesen.`;

export const PARSE_LIMIT_STEP_TEXTS: Readonly<
  Record<'too-complex' | 'budget-exhausted', Readonly<Record<BpmnRefusalStep, string>>>
> = {
  'too-complex': {
    'read-upload':
      'Die Datei braucht zum Lesen mehr Rechenzeit oder Speicher, als analyzr einer Datei gibt. Exportier das Modell erneut oder teile es auf mehrere Dateien auf.',
    'read-stored':
      'Die gespeicherte Datei dieses Modells lässt sich nicht mehr für Ergänzungen lesen: Das braucht mehr Rechenzeit oder Speicher, als analyzr einer Datei gibt. Importier eine korrigierte Fassung des Modells.',
    'apply-amendments': `Die Ergänzungen dieses Modells lassen sich nicht auf seine Datei anwenden: Das braucht mehr Rechenzeit oder Speicher, als analyzr einer Datei gibt. ${ALL_WITHDRAWN}`,
  },
  'budget-exhausted': {
    'read-upload':
      'Diese Anfrage hat die Rechenzeit aufgebraucht, die analyzr zum Lesen von BPMN gibt. Verteil die Dateien auf mehrere Importe.',
    'read-stored':
      'Diese Anfrage hat die Rechenzeit aufgebraucht, die analyzr zum Lesen von BPMN gibt, bevor die gespeicherte Datei dieses Modells gelesen war. Verteil die Arbeit auf mehrere Anfragen.',
    'apply-amendments':
      'Diese Anfrage hat die Rechenzeit aufgebraucht, die analyzr zum Lesen von BPMN gibt, bevor die Ergänzungen dieses Modells angewendet waren. Verteil die Arbeit auf mehrere Anfragen, etwa die Dateien auf mehrere Importe.',
  },
};

/** The problem's `step` member, where it names one analyzr knows. */
export function refusalStep(step: unknown): BpmnRefusalStep | undefined {
  return BPMN_REFUSAL_STEPS.find((s) => s === step);
}

/**
 * Whether withdrawing every amendment of the model ends a refusal (owner
 * decision „Knopf beim Fehler“), so the web offers {@link WITHDRAW_ALL_LABEL}
 * next to it: a 422 `bpmn-invalid` where the server refused to apply the
 * model's live amendments to its file (`step` `apply-amendments`: an
 * amendment, a withdrawal that leaves amendments, an import's file), which
 * that withdrawal does not need. Not `server-busy` (a busy server refuses
 * nothing for good, its remedy is a later attempt) nor `budget-exhausted`
 * (a request's budget is spent by many files at once, never by one: fewer
 * files in one import end it).
 */
export function offersWithdrawAll(problem: unknown): boolean {
  return refusalWithdrawingAllEnds(problem, ['apply-amendments']);
}

/**
 * {@link offersWithdrawAll} for a refusal of one amendment's withdrawal or
 * its dry run: at `read-stored` too, where the server read the stored file
 * for the amendments that stay, which withdrawing all of them at once does
 * not need either (it reads the file only where the model's stored facts
 * are of an earlier facts version, which is rare). Not in the amendment
 * form: an amendment needs the stored file read whatever is withdrawn.
 */
export function withdrawalOffersWithdrawAll(problem: unknown): boolean {
  return refusalWithdrawingAllEnds(problem, ['apply-amendments', 'read-stored']);
}

function refusalWithdrawingAllEnds(problem: unknown, steps: readonly BpmnRefusalStep[]): boolean {
  if (typeof problem !== 'object' || problem === null) return false;
  const { code, reason, step } = problem as Record<string, unknown>;
  const known = refusalStep(step);
  return (
    code === 'bpmn-invalid' &&
    known !== undefined &&
    steps.includes(known) &&
    reason !== 'server-busy' &&
    reason !== 'budget-exhausted'
  );
}

/**
 * The German sentence for a problem: by its reason and the step the server
 * refused (`too-complex`, `budget-exhausted`), else its reason's, else its
 * code's.
 */
export function problemText(code: ProblemCode, reason?: unknown, step?: unknown): string {
  if (typeof reason === 'string') {
    const known = refusalStep(step);
    if (known !== undefined && (reason === 'too-complex' || reason === 'budget-exhausted')) {
      return PARSE_LIMIT_STEP_TEXTS[reason][known];
    }
    const text = PROBLEM_REASON_TEXTS[reason];
    if (text !== undefined) return text;
  }
  return PROBLEM_TEXTS[code] ?? PROBLEM_TEXTS.internal;
}
