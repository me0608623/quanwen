import { describe, expect, it } from 'vitest';
import { portableConfig } from './portable-config';

const options = [{ id: 'a1' }, { id: 'b2' }, { id: 'c3' }];

describe('portableConfig', () => {
  it('converts selectedOptionId strings matching option ids to option-<index>', () => {
    const raw = {
      skipLogic: [
        { selectedOptionId: 'a1', target: 'p2' },
        { selectedOptionId: 'c3', target: 'p3' },
      ],
    };
    expect(portableConfig(raw, options)).toEqual({
      skipLogic: [
        { selectedOptionId: 'option-0', target: 'p2' },
        { selectedOptionId: 'option-2', target: 'p3' },
      ],
    });
  });

  it('returns {} for non-record inputs including arrays', () => {
    expect(portableConfig(null, options)).toEqual({});
    expect(portableConfig(42, options)).toEqual({});
    expect(portableConfig('x', options)).toEqual({});
    expect(portableConfig([1, 2], options)).toEqual({});
  });

  it('does not rewrite unmatched or duplicate option ids', () => {
    const raw = {
      skipLogic: [{ selectedOptionId: 'zz' }, { selectedOptionId: 'a1' }],
    };
    expect(portableConfig(raw, [{ id: 'a1' }, { id: 'a1' }])).toEqual(raw);
  });

  it('uses the first index for unique-id lookups and keeps order', () => {
    const raw = { skipLogic: [{ selectedOptionId: 'b2' }, { selectedOptionId: 'a1' }] };
    expect(portableConfig(raw, options)).toEqual({
      skipLogic: [{ selectedOptionId: 'option-1' }, { selectedOptionId: 'option-0' }],
    });
  });

  it('preserves malformed rules and non-string selectedOptionId', () => {
    const raw = {
      skipLogic: [null, 7, { selectedOptionId: 12 }, { other: true }, { selectedOptionId: 'a1' }],
    };
    expect(portableConfig(raw, options)).toEqual({
      skipLogic: [null, 7, { selectedOptionId: 12 }, { other: true }, { selectedOptionId: 'option-0' }],
    });
  });

  it('preserves other rule types and unrelated fields', () => {
    const raw = {
      required: true,
      skipLogic: [{ selectedOptionId: 'a1', hiddenQuestionIds: ['q9'] }],
      jumpLogic: [{ selectedOptionId: 'b2' }],
    };
    expect(portableConfig(raw, options)).toEqual({
      required: true,
      skipLogic: [{ selectedOptionId: 'option-0', hiddenQuestionIds: ['q9'] }],
      jumpLogic: [{ selectedOptionId: 'b2' }],
    });
  });

  it('keeps unknown object references without deep copying', () => {
    const nested = { deep: { value: 1 } };
    const raw = { skipLogic: [], meta: nested };
    const out = portableConfig(raw, options);
    expect(out.meta).toBe(nested);
  });

  it('does not mutate the input', () => {
    const raw = { skipLogic: [{ selectedOptionId: 'a1' }] };
    const snapshot = JSON.parse(JSON.stringify(raw));
    portableConfig(raw, options);
    expect(raw).toEqual(snapshot);
  });

  it('handles a missing or malformed skipLogic field', () => {
    expect(portableConfig({ other: 1 }, options)).toEqual({ other: 1 });
    expect(portableConfig({ skipLogic: 'bad' }, options)).toEqual({ skipLogic: 'bad' });
    expect(portableConfig({ skipLogic: [] }, options)).toEqual({ skipLogic: [] });
  });
});
