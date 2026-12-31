/**
 * The gap part of the simulation agent's policy (`sim-policy-1`, M6 §4.7):
 * which facts the claimed model lacks, as `gaps` and as no-links coded
 * `missing-info`. Deterministic and LLM-free, a function of the claim input
 * and of this run's verdicts alone. It changes no verdict: a `missing-info`
 * no-link is one the score gave already, with another reason.
 *
 * It follows `analyzr-relations@0.4.0` §9 and §11 as far as a claim alone can
 * tell, and stays quiet where it cannot (a wrong gap costs a person's time):
 *
 * - **`missing-info`** ({@link MissingFacts.missingInfo}): a message or signal
 *   no-link of at least half the ask threshold whose end in this model no
 *   message flow of its file serves, with an end that shows no name of its own
 *   and a side without any documentation. Neither the name nor a text can
 *   decide it.
 * - **gaps** ({@link MissingFacts.gaps}), in this order, one per subject, at
 *   most 20. An element linked by a live relation or a proposal of this run
 *   lacks nothing:
 *   1. `unknown-call-target`: a call with the finding `unresolved-call`, or
 *      `dynamic-call` without documentation. Not a call without a target in a
 *      model that is not executed, where that is normal (§8.10);
 *   2. `missing-partner`: a message or signal end with the finding
 *      `dangling-throw` or `unmatched-catch`, unless its label or name speaks
 *      of an outside party ({@link OUTSIDE_PARTIES}) or a `missing-info`
 *      no-link asks about it already;
 *   3. `external-party-unclear`: a pool without a process whose id names
 *      something else than an outside party. One whose name speaks of such a
 *      party, one only tasks talk to (analyzr itself asks people about it,
 *      §8.11), one whose id spells no name, and any pool in a file with several
 *      processes (the claim does not say which pool is whose), is left out;
 *   4. `missing-partner`: a none end whose label hands something over to
 *      somebody („… an QM gemeldet“) whom no process or call of the claim is
 *      named after;
 *   5. `unknown-trigger`: a none start of a process no one calls, with no label
 *      or one that only says „Start“;
 *   6. `missing-documentation`: a process without any, where a pair of it could
 *      only be asked about. Other undocumented processes are left to analyzr's
 *      own question.
 *
 * Rules 2 to 4 leave out what the procedure's partner search leaves out: ends
 * the claim's bound cut, and all of them where the claim cannot name them.
 * Nothing is asked where a person answered already. Texts are German, as the
 * review screen shows them. Rules and words were set on the dev landscapes
 * (`nordwind-handel`, `nordwind-gaps`) only.
 */
import {
  MAX_GAP_TEXT_CHARS,
  MAX_SUBMISSION_GAPS,
  type ClaimFact,
  type ClaimInput,
  type GapKind,
} from '@analyzr/contracts';

import { clip, normalizeLabel, quoteDe, words } from './text.ts';

/** A fact the model lacks, as sent in `submit_analysis` (`gaps`). */
export interface Gap {
  subject: string;
  kind: GapKind;
  text: string;
}

interface Pair {
  type: string;
  from: string;
  to: string;
}

export interface MissingFacts {
  /** The reason of a no-link one missing fact would decide; `null` where none would. */
  missingInfo(pair: Pair, score: number): string | null;
  /** The gaps, given this run's proposals and no-links. */
  gaps(
    proposals: readonly (Pair & { question: string | null })[],
    noLinks: readonly (Pair & { reason: string })[],
  ): Gap[];
}

/** The code of a no-link that one missing fact would decide. */
export const MISSING_INFO = 'missing-info';

/** Words that name an outside party: the procedure's own examples and their like. */
export const OUTSIDE_PARTIES: ReadonlySet<string> = new Set(
  (
    'kunde kunden customer customers lieferant lieferanten supplier suppliers vendor bank banken ' +
    'behoerde behoerden authority finanzamt spedition spediteur carrier marktplatz marketplace'
  ).split(' '),
);

/** Start labels that do not say what starts the process (normalized). */
const BARE_STARTS: ReadonlySet<string> = new Set([
  '',
  'start',
  'start event',
  'startereignis',
  'startevent',
  'beginn',
  'begin',
  'anfang',
  'prozessstart',
  'prozess gestartet',
  'process start',
  'process started',
]);

/** A label that hands something over, with the receiver. */
const HANDOVERS = [
  /(?:^|\s)an (?:(?:den|die|das) )?(.+?) (?:übergeben|weitergegeben|weitergeleitet|abgegeben|gemeldet|verwiesen)$/iu,
  /(?:^|\s)(?:handed over|passed on|forwarded|reported|referred|escalated) to (?:the )?(.+)$/iu,
];

/** Longer labels are prose; the patterns above also try every „an“ of a label. */
const HANDOVER_CHARS = 200;

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const speaksOfOutside = (...texts: (string | undefined)[]): boolean =>
  texts.some((t) => words(t ?? '').some((w) => OUTSIDE_PARTIES.has(w)));

/** Reads the claim once for the rules above; a no-link is plausible from `plausibleAt` on. */
export function missingFacts(input: ClaimInput, plausibleAt: number): MissingFacts {
  const { model } = input;
  const own = new Map<string, ClaimFact>();
  for (const f of input.facts) if (!own.has(f.ref)) own.set(f.ref, f);
  const answered = new Set<string>((input.answers ?? []).map((a) => a.subject));
  /** No engine and no executable process: the model only describes the work (§8.10). */
  const describesOnly = model.engine === null && !model.processes.some((p) => p.isExecutable);
  const flows = input.facts.filter((f) => f.kind === 'message_flow');
  const flowEnds = new Set<string | undefined>(flows.flatMap((f) => [f.from, f.to]));

  const processOf = (f: ClaimFact): string => `${model.key}#${f.process ?? ''}`;
  const processName = (ref: string): string => {
    const id = ref.slice(ref.indexOf('#') + 1);
    const p = model.processes.find((x) => x.processId === id);
    return quoteDe(p?.name ?? p?.participantName ?? id);
  };
  /** The element's label, or its id where it has none. */
  const nameOf = (ref: string): string => {
    const label = own.get(ref)?.label ?? input.partners[ref]?.label ?? '';
    return quoteDe(label.trim() === '' ? ref.slice(ref.indexOf('#') + 1) : label);
  };
  /** An endpoint of a pair: whether it shows a name of its own, and its process if no text says what either is. */
  const endOf = (ref: string): { named: boolean; undocumented: string | null } => {
    const fact = own.get(ref);
    if (fact) {
      const process = processOf(fact);
      const told = [fact.doc, own.get(process)?.doc].some((d) => d !== undefined);
      return {
        named: fact.key !== undefined,
        undocumented:
          told || answered.has(ref) || answered.has(process) ? null : processName(process),
      };
    }
    const partner = input.partners[ref];
    // Not described by the claim: nothing says it lacks anything.
    const process = partner && input.partnerProcesses?.[partner.process];
    if (!process) return { named: true, undocumented: null };
    const told = [partner.doc, process.doc].some((d) => d !== undefined);
    return {
      named: partner.key !== undefined,
      undocumented:
        told || answered.has(ref) || answered.has(partner.process)
          ? null
          : quoteDe(process.name ?? partner.process.slice(partner.process.indexOf('#') + 1)),
    };
  };

  return {
    missingInfo({ type, from, to }, score) {
      if (type !== 'message' && type !== 'signal') return null;
      if (score < plausibleAt || flowEnds.has(from) || flowEnds.has(to)) return null;
      const [a, b] = [endOf(from), endOf(to)];
      const undocumented = a.undocumented ?? b.undocumented;
      if ((a.named && b.named) || undocumented === null) return null;
      const name = type === 'message' ? 'Nachrichtenname' : 'Signalname';
      return (
        `${MISSING_INFO}: Ob ${nameOf(to)} auf ${nameOf(from)} wartet, sagt keines der beiden Modelle: ` +
        `Kein gemeinsamer ${name} verbindet sie, und ${undocumented} ist nicht dokumentiert.`
      );
    },

    gaps(proposals, noLinks) {
      const live = input.relations.filter(
        (r) => r.status !== 'rejected' && r.endpointState !== 'missing',
      );
      const linked = new Set<string>([...proposals, ...live].flatMap((r) => [r.from, r.to]));
      const findings = (input.findings ?? []).filter((f) => own.has(f.refs[0] ?? ''));
      const found = (...kinds: string[]) =>
        findings.flatMap((f) => {
          const fact = kinds.includes(f.kind) ? own.get(f.refs[0] ?? '') : undefined;
          return fact && !linked.has(fact.ref) ? [{ kind: f.kind, fact }] : [];
        });
      /** The facts of a kind that nothing links, for the rules on starts and ends. */
      const boundary = (kind: 'evt_start' | 'evt_end') =>
        input.facts.filter(
          (f) =>
            f.kind === kind &&
            f.eventDef === 'none' &&
            (f.scope ?? 'process') === 'process' &&
            !linked.has(f.ref),
        );

      const gaps = new Map<string, Gap>();
      const report = (items: readonly Gap[]) => {
        for (const g of [...items].sort((a, b) => compare(a.subject, b.subject))) {
          if (gaps.has(g.subject) || answered.has(g.subject)) continue;
          gaps.set(g.subject, { ...g, text: clip(g.text, MAX_GAP_TEXT_CHARS) });
        }
      };

      // 1. Calls.
      report(
        found('unresolved-call', 'dynamic-call').flatMap(({ kind, fact }) => {
          const call = nameOf(fact.ref);
          const gap = (text: string): Gap[] => [
            { subject: fact.ref, kind: 'unknown-call-target', text },
          ];
          if (kind === 'dynamic-call') {
            return fact.doc === undefined
              ? gap(
                  `Das Ziel von ${call} steht erst zur Laufzeit fest, und keine Dokumentation am Aufruf nennt es.`,
                )
              : [];
          }
          if (fact.key !== undefined) {
            return gap(
              `Als Ziel nennt ${call} den Prozess ${quoteDe(fact.key)}, und kein Modell enthält ihn.`,
            );
          }
          // Absent: the call names no target.
          return describesOnly
            ? []
            : gap(
                `${call} nennt keinen Prozess, den ein Modell enthält, und die Bezeichnung allein legt keinen fest.`,
              );
        }),
      );

      // 2 to 4. Partners, where the claim shows what there is to search.
      const cut = (input.findings ?? []).find((f) => f.kind === 'claim-bound');
      const left = new Set<string>(cut?.refs ?? []);
      if (input.bounds?.candidates?.state !== 'unavailable' && cut?.refCount === undefined) {
        const asked = new Set<string>(
          [...noLinks, ...(input.judged ?? [])].flatMap((n) =>
            'reason' in n && n.reason.startsWith(`${MISSING_INFO}:`) ? [n.from, n.to] : [],
          ),
        );
        report(
          found('dangling-throw', 'unmatched-catch').flatMap(({ kind, fact }) => {
            const { ref, label, key } = fact;
            if (left.has(ref) || asked.has(ref) || speaksOfOutside(label, key)) return [];
            const name = key === undefined ? '' : ` ${quoteDe(key)}`;
            const end = nameOf(ref);
            const signal = fact.kind.startsWith('sig_');
            const text =
              kind === 'dangling-throw'
                ? signal
                  ? `Kein Modell fängt das Signal${name}, das ${end} wirft.`
                  : `Kein Modell empfängt die Nachricht${name}, die ${end} sendet.`
                : signal
                  ? `Kein Modell wirft das Signal${name}, auf das ${end} wartet.`
                  : `Kein Modell sendet die Nachricht${name}, auf die ${end} wartet.`;
            return [{ subject: ref, kind: 'missing-partner', text }];
          }),
        );
        report(pools().filter(({ subject }) => !left.has(subject)));
        const named = namedHere();
        report(
          boundary('evt_end').flatMap(({ ref, label }) => {
            const receiver = receiverOf(label);
            if (receiver === null || left.has(ref) || speaksOfOutside(receiver)) return [];
            if (words(receiver).some((w) => named.has(w))) return [];
            return [
              {
                subject: ref,
                kind: 'missing-partner',
                text: `${quoteDe(label)} übergibt an ${quoteDe(receiver)}, und kein Modell schließt dort an.`,
              },
            ];
          }),
        );
      }

      // 5. Starts.
      report(
        boundary('evt_start').flatMap((f) => {
          const process = processOf(f);
          if (!BARE_STARTS.has(normalizeLabel(f.label)) || linked.has(process)) return [];
          if (answered.has(process)) return [];
          const label =
            f.label.trim() === '' ? 'hat keine Bezeichnung' : `heißt nur ${quoteDe(f.label)}`;
          return [
            {
              subject: f.ref,
              kind: 'unknown-trigger',
              text: `Das Startereignis ${label}, und kein Modell ruft ${processName(process)} auf.`,
            },
          ];
        }),
      );

      // 6. Documentation, for the first pair of the process that could only be asked about.
      const questions = [
        ...proposals.filter((r) => r.question !== null),
        ...live.filter(
          (r) => r.status === 'proposed' && r.question !== undefined && r.notes === undefined,
        ),
      ].filter((r) => r.type !== 'call' && r.type !== 'manual');
      report(
        questions.flatMap((r) =>
          [r.from, r.to].flatMap((ref): Gap[] => {
            const fact = own.get(ref);
            if (!fact || endOf(ref).undocumented === null) return [];
            return [
              {
                subject: processOf(fact),
                kind: 'missing-documentation',
                text: `${processName(processOf(fact))} hat keine Dokumentation; ob ${nameOf(r.from)} und ${nameOf(r.to)} dasselbe Ereignis sind, entscheiden die Bezeichnungen allein nicht.`,
              },
            ];
          }),
        ),
      );
      return [...gaps.values()].slice(0, MAX_SUBMISSION_GAPS);

      /** Pools without a process that nothing links and that are no outside party by id or name. */
      function pools(): Gap[] {
        if (model.processes.length !== 1) return [];
        const at = new Map<string, { flow: string; end: string }[]>();
        const names = new Map<string, string | undefined>();
        for (const { from, to, label, fromPool, toPool } of flows) {
          if (from === undefined || to === undefined || own.has(from) === own.has(to)) continue;
          const [pool, end] = own.has(from) ? [to, from] : [from, to];
          at.set(pool, [...(at.get(pool) ?? []), { flow: label, end }]);
          names.set(pool, own.has(from) ? toPool : fromPool);
        }
        return [...at].flatMap(([pool, exchanges]): Gap[] => {
          if (exchanges.every(({ end }) => own.get(end)?.kind === 'task')) return [];
          if (speaksOfOutside(names.get(pool))) return [];
          const name = words(pool.slice(pool.indexOf('#') + 1)).filter(
            (w) => w !== 'participant' && w !== 'pool',
          );
          const spelled = name.length > 0 && name.every((w) => /^\p{L}+$/u.test(w));
          if (!spelled || name.every((w) => OUTSIDE_PARTIES.has(w))) return [];
          if (exchanges.some(({ end }) => linked.has(end) || answered.has(end))) return [];
          const [first] = exchanges;
          if (!first) return [];
          const about = first.flow.trim() === '' ? '' : ` zur Nachricht ${quoteDe(first.flow)}`;
          return [
            {
              subject: pool,
              kind: 'external-party-unclear',
              text: `Der Pool${about} hat keinen Prozess, und kein Modell passt als Partner von ${nameOf(first.end)}.`,
            },
          ];
        });
      }

      /** The words of every process and call the claim names. */
      function namedHere(): Set<string> {
        return new Set(
          [
            ...model.processes.flatMap((p) => [p.name, p.participantName]),
            ...input.facts.filter((f) => f.kind === 'call').flatMap((f) => [f.label, f.key]),
            ...Object.values(input.partnerProcesses ?? {}).map((p) => p.name),
          ].flatMap((text) => words(text ?? '')),
        );
      }
    },
  };
}

/** Whom a label hands something over to; `null` where it does not say so. */
export function receiverOf(label: string): string | null {
  const text = label.replace(/\s+/g, ' ').trim();
  if (text.length > HANDOVER_CHARS) return null;
  for (const pattern of HANDOVERS) {
    const receiver = pattern.exec(text)?.[1];
    if (receiver !== undefined) return receiver;
  }
  return null;
}
