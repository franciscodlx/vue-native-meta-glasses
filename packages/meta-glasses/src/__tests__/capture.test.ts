import { describe, expect, it } from 'vitest';
import { captureArgs, cameraArgs, withRetries } from '../capture';
import { MetaGlassesError } from '../errors';

describe('cameraArgs / captureArgs', () => {
  it('fills the defaults', () => {
    expect(captureArgs()).toEqual({
      quality: 'medium',
      frameRate: 15,
      timeoutMs: 20000,
      maxSide: 1024,
      jpegQuality: 0.7,
      includeBase64: false,
      retries: 1,
    });
  });

  it.each([
    [{ quality: 'ultra' as never }],
    [{ frameRate: 60 as never }],
    [{ timeoutMs: 0 }],
  ])('rejects invalid camera options %p', (options) => {
    expect(() => cameraArgs(options)).toThrow(MetaGlassesError);
  });

  it.each([
    [{ maxSide: 10 }],
    [{ jpegQuality: 0 }],
    [{ jpegQuality: 1.5 }],
    [{ retries: -1 }],
    [{ retries: 1.5 }],
  ])('rejects invalid capture options %p', (options) => {
    expect(() => captureArgs(options)).toThrow(MetaGlassesError);
  });
});

describe('withRetries', () => {
  it('returns the first success and how many tries it took', async () => {
    let calls = 0;
    const result = await withRetries(2, async () => {
      calls++;
      if (calls < 2) throw { code: 'CAPTURE_FAILED', message: 'dropped' };
      return 'photo';
    });
    expect(result).toEqual({ value: 'photo', attempts: 2 });
  });

  it('gives up after 1 + retries attempts', async () => {
    let calls = 0;
    await expect(
      withRetries(1, async () => {
        calls++;
        throw { code: 'TIMEOUT', message: 'late' };
      })
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(calls).toBe(2);
  });

  it('does not retry errors a new attempt cannot fix', async () => {
    let calls = 0;
    await expect(
      withRetries(3, async () => {
        calls++;
        throw { code: 'PERMISSION_DENIED', message: 'no' };
      })
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(calls).toBe(1);
  });
});
