import { describe, expect, it } from 'vitest';
import { MetaGlassesError, toMetaGlassesError } from '../errors';

describe('toMetaGlassesError', () => {
  it('keeps a known native code and its message', () => {
    const e = toMetaGlassesError({
      code: 'NO_DEVICE',
      message: 'Los lentes están plegados.',
    });
    expect(e).toBeInstanceOf(MetaGlassesError);
    expect(e.code).toBe('NO_DEVICE');
    expect(e.message).toBe('Los lentes están plegados.');
  });

  it('maps an unknown code to UNKNOWN', () => {
    expect(toMetaGlassesError({ code: 'E_WEIRD', message: 'x' }).code).toBe(
      'UNKNOWN'
    );
  });

  it('handles non-objects', () => {
    const e = toMetaGlassesError('boom');
    expect(e.code).toBe('UNKNOWN');
    expect(e.message).toBe('boom');
  });

  it('returns the same instance when already converted', () => {
    const original = new MetaGlassesError('BUSY', 'busy');
    expect(toMetaGlassesError(original)).toBe(original);
  });
});
