import { describe, expect, it } from 'vitest';

import { AnyMessage, MessageType, validateMessage } from '../messages';

describe('validateMessage', () => {
  it('accepts valid ContentCaptured payload', () => {
    const msg: AnyMessage = {
      type: MessageType.ContentCaptured,
      payload: { sourceUrl: 'https://example.com', items: [], capturedAt: '2025-01-01T00:00:00Z' },
    };
    expect(validateMessage(msg)).toEqual({ ok: true });
  });

  it('rejects ContentCaptured missing required fields', () => {
    const msg: AnyMessage = {
      type: MessageType.ContentCaptured,
      payload: { sourceUrl: 'https://example.com', items: [] }, // missing capturedAt
    };
    expect(validateMessage(msg)).toEqual({ ok: false, error: 'invalid payload' });
  });

  it('accepts DownloadFormatted with allowed format', () => {
    const msg: AnyMessage = {
      type: MessageType.DownloadFormatted,
      payload: { sourceUrl: 'https://example.com', format: 'html' },
    };
    expect(validateMessage(msg)).toEqual({ ok: true });
  });

  it('rejects DownloadFormatted with bad format', () => {
    const msg: AnyMessage = {
      type: MessageType.DownloadFormatted,
      payload: { sourceUrl: 'https://example.com', format: 'pdf' },
    };
    expect(validateMessage(msg)).toEqual({ ok: false, error: 'invalid payload' });
  });

  it('rejects unknown message type', () => {
    const msg = { type: 'unknown-type' as MessageType, payload: {} };
    expect(validateMessage(msg as AnyMessage)).toEqual({ ok: false, error: 'unknown message type' });
  });

  it('accepts SelectGeneratedTitle with numeric index', () => {
    const msg: AnyMessage = {
      type: MessageType.SelectGeneratedTitle,
      payload: { index: 1 },
    };
    expect(validateMessage(msg)).toEqual({ ok: true });
  });

  it('rejects SelectGeneratedTitle without numeric index', () => {
    const msg: AnyMessage = {
      type: MessageType.SelectGeneratedTitle,
      payload: { index: '1' },
    };
    expect(validateMessage(msg)).toEqual({ ok: false, error: 'invalid payload' });
  });
});
