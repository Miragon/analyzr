import type { Fact, FactKind, ProjectFacts } from '@analyzr/contracts';
import { describe, expect, it } from 'vitest';

import { headFingerprints } from '../../src/domain/fingerprints.ts';

function fact(ref: string, kind: FactKind, fingerprint: string): Fact {
  const [modelKey = '', elementId = ''] = ref.split('#');
  return {
    modelKey,
    ref: ref as Fact['ref'],
    kind,
    elementId,
    processId: 'P',
    scope: 'process',
    eventDef: 'multiple',
    label: '',
    keyRaw: '',
    keyNorm: '',
    fingerprint,
    attrs: {},
  };
}

const projectFacts: ProjectFacts = {
  models: [
    {
      modelKey: 'm/a',
      factsVersion: '1',
      processes: [],
      messageFlows: [],
      // One element with a message and a signal definition: two facts, one ref.
      facts: [
        fact('m/a#T', 'msg_throw', 'aaaaaaaaaaaa'),
        fact('m/a#T', 'sig_throw', 'bbbbbbbbbbbb'),
      ],
    },
    {
      modelKey: 'm/b',
      factsVersion: '1',
      processes: [],
      messageFlows: [],
      facts: [fact('m/b#C', 'msg_catch', 'cccccccccccc'), fact('m/b#P', 'process', 'dddddddddddd')],
    },
  ],
};

describe('headFingerprints', () => {
  const fps = headFingerprints(projectFacts);

  it('anchors a message relation to the msg_* fact and a signal relation to the sig_* fact of one element', () => {
    expect(fps.get('message', 'from', 'm/a#T')).toBe('aaaaaaaaaaaa');
    expect(fps.get('signal', 'from', 'm/a#T')).toBe('bbbbbbbbbbbb');
    expect(fps.get('message', 'to', 'm/b#C')).toBe('cccccccccccc');
  });

  it('treats a ref without a fact of the fitting kind as missing', () => {
    expect(fps.get('signal', 'to', 'm/b#C')).toBeUndefined();
    expect(fps.get('message', 'to', 'm/a#T')).toBeUndefined();
    expect(fps.get('call', 'to', 'm/b#P')).toBe('dddddddddddd');
    expect(fps.get('call', 'from', 'm/b#P')).toBeUndefined();
    expect(fps.get('message', 'from', 'm/x#T')).toBeUndefined();
  });

  it('takes a task for a message’s end only on the side it talks to a pool on (M6 §3.12)', () => {
    const flow = (id: string, attrs: Fact['attrs']): Fact => ({
      ...fact(`m/a#${id}`, 'message_flow', 'ffffffffffff'),
      processId: null,
      attrs,
    });
    const tasks = ['Send', 'Quiet', 'Joined'].map((id) => fact(`m/a#${id}`, 'task', `${id}-fp`));
    const [model] = projectFacts.models;
    if (!model) throw new Error('no model');
    const drawn = headFingerprints({
      models: [
        {
          ...model,
          facts: [
            ...tasks,
            flow('F1', { sourceRef: 'm/a#Send', targetRef: 'm/a#Pool', targetPool: 'Lager' }),
            // Its pool has a process, so the flow names none.
            flow('F2', { sourceRef: 'm/a#Joined', targetRef: 'm/a#Pool_2' }),
          ],
        },
      ],
    });
    expect(drawn.get('message', 'from', 'm/a#Send')).toBe('Send-fp');
    expect(drawn.get('message', 'to', 'm/a#Send')).toBeUndefined();
    for (const id of ['Quiet', 'Joined']) {
      expect(drawn.get('message', 'from', `m/a#${id}`), id).toBeUndefined();
      expect(drawn.get('manual', 'from', `m/a#${id}`), id).toBe(`${id}-fp`);
    }
  });

  it('accepts any kind for manual relations, first in FactKind order', () => {
    expect(fps.get('manual', 'from', 'm/a#T')).toBe('aaaaaaaaaaaa');
    expect(fps.get('manual', 'to', 'm/b#P')).toBe('dddddddddddd');
  });
});
