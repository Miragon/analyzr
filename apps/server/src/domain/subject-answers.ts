/**
 * What an answer to an open question keeps of its question (M6 S7 step 1):
 * the question's text and the state of its subject when it was answered. The
 * item's id is a one-way hash, and the item goes when its source changes, so
 * without these a stored „Ja, macht DHL“ says neither what it answers nor
 * whether its element is still the one that was asked about. Pure.
 */
import { createHash } from 'node:crypto';

import { MAX_ANSWER_CHARS, type OpenQuestion, type OpenQuestionSubject } from '@analyzr/contracts';

import type { OpenQuestionIndex } from './open-questions/model.ts';
import { cutText } from './warnings.ts';

/** Longest stored question text: as long as an answer's (a pool's question names all its messages). */
export const MAX_ASKED_CHARS = MAX_ANSWER_CHARS;

/**
 * The item's question as the lists show it, cut to {@link MAX_ASKED_CHARS}.
 * Without the `detail`: it says why the question is asked now (agents'
 * reasons, how many proposals wait) and may change while the question stays.
 */
export function askedText(question: Pick<OpenQuestion, 'text'>): string {
  return cutText(question.text, MAX_ASKED_CHARS);
}

/**
 * The version of an answer's subject, from the subject and the head facts
 * alone, so it can be computed again later: an answer holds for the subject
 * as long as its stored version is the head's.
 *
 * It is the version the items about the subject have (M6 §4.2), hashed: an
 * element's or process's kinds and fingerprints (its name, the name or target
 * it refers to, its event definition and scope; not its documentation, its
 * layout or anything elsewhere in the model), and for a black box, which has
 * no fact, its message flows' ends with their facts and the flows' names. So
 * it changes exactly when a question that offers the outside mark gets a new
 * id and is asked again. A question that only goes (its partner was imported,
 * a link accepted) leaves it as it is, and it leaves out what a kind reads
 * beyond its subject (the other copies of a duplicated process id, a
 * process's unnamed events).
 *
 * `null` for every other subject type, which has no facts of its own, and
 * where the head facts do not say what the subject is: an element or process
 * they lack, a pool that lost its flows or has a process by now, a `message`
 * a name amendment writes. Nothing tells whether such an answer still holds,
 * so `null` never equals a version, not even another `null`.
 */
export function subjectVersion(ix: OpenQuestionIndex, subject: OpenQuestionSubject): string | null {
  const version = factsOf(ix, subject);
  return version === null ? null : createHash('sha256').update(version, 'utf8').digest('hex');
}

function factsOf(ix: OpenQuestionIndex, { type, id }: OpenQuestionSubject): string | null {
  if (type !== 'ref' && type !== 'process') return null;
  if (ix.factsAt(id).length > 0) return ix.factVersion([id]);
  if (!ix.isBlackBox(id)) return null;
  const flows = ix.messageFlowsAt(id);
  return flows.length === 0 ? null : ix.boxVersion(id, flows);
}
