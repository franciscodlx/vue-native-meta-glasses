import { describe, expect, it } from 'vitest';
import { status } from '../__fixtures__/native';
import { isMetaAiCallback, parseStatus } from '../status';

describe('parseStatus', () => {
  it('is ready when registered, permitted, with glasses and no update pending', () => {
    expect(parseStatus(status()).ready).toBe(true);
  });

  it.each([
    [{ registration: 'available' }],
    [{ cameraPermission: 'denied' }],
    [{ activeDevice: false }],
    [{ updateRequired: 'firmware' }],
    [{ configured: false }],
  ])('is not ready with %p', (overrides) => {
    expect(parseStatus(status(overrides)).ready).toBe(false);
  });

  it('falls back to safe values for states it does not know', () => {
    const parsed = parseStatus(
      status({
        registration: 'weird',
        session: '???',
        camera: 'x',
        cameraPermission: 'maybe',
        updateRequired: 'y',
      })
    );
    expect(parsed).toMatchObject({
      registration: 'unavailable',
      session: 'idle',
      camera: 'stopped',
      cameraPermission: 'unknown',
      updateRequired: 'none',
    });
  });
});

describe('isMetaAiCallback', () => {
  it('recognizes the Meta AI callback query parameter', () => {
    expect(isMetaAiCallback('myapp://?metaWearablesAction=register&x=1')).toBe(
      true
    );
    expect(
      isMetaAiCallback('myapp://cb?a=1&metaWearablesAction=permission')
    ).toBe(true);
  });

  it('ignores other links to the app', () => {
    expect(isMetaAiCallback('myapp://level/3')).toBe(false);
  });
});
