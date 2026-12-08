import { describe, it, expect } from 'vitest';
import { generateStorageKey } from '../../../../src/modules/attachments/storage/storage-key.js';

describe('generateStorageKey', () => {
  it('generates key matching pattern for PDF', () => {
    const key = generateStorageKey('application/pdf');
    expect(key).toMatch(/^attachments\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.pdf$/);
  });

  it('PNG -> .png', () => {
    expect(generateStorageKey('image/png')).toMatch(/\.png$/);
  });

  it('JPEG -> .jpg', () => {
    expect(generateStorageKey('image/jpeg')).toMatch(/\.jpg$/);
  });

  it('DOCX -> .docx', () => {
    expect(
      generateStorageKey(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      ),
    ).toMatch(/\.docx$/);
  });

  it('XLSX -> .xlsx', () => {
    expect(
      generateStorageKey(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      ),
    ).toMatch(/\.xlsx$/);
  });

  it('TXT -> .txt', () => {
    expect(generateStorageKey('text/plain')).toMatch(/\.txt$/);
  });

  it('two calls produce different UUIDs', () => {
    const a = generateStorageKey('application/pdf');
    const b = generateStorageKey('application/pdf');
    expect(a).not.toBe(b);
  });

  it('uses provided now date for YYYY/MM', () => {
    const key = generateStorageKey('application/pdf', new Date('2026-12-15T00:00:00Z'));
    expect(key).toMatch(/^attachments\/2026\/12\//);
  });

  it('pads single-digit month to 2 digits', () => {
    expect(generateStorageKey('application/pdf', new Date('2026-01-15T00:00:00Z'))).toMatch(
      /attachments\/2026\/01\//,
    );
    expect(generateStorageKey('application/pdf', new Date('2026-09-15T00:00:00Z'))).toMatch(
      /attachments\/2026\/09\//,
    );
  });

  it('throws on unsupported MIME type', () => {
    expect(() => generateStorageKey('image/svg+xml' as never)).toThrow(/unsupported MIME/);
  });

  it('default now produces current year', () => {
    const currentYear = new Date().getUTCFullYear();
    const key = generateStorageKey('application/pdf');
    expect(key).toMatch(new RegExp(`attachments/${currentYear}/`));
  });

  it('does not use originalFilename for extension (MIME-derived)', () => {
    // Simulated: caller could pass any filename to upload; key extension must
    // always come from MIME, not filename
    const key = generateStorageKey('application/pdf');
    expect(key.endsWith('.pdf')).toBe(true);
  });
});
