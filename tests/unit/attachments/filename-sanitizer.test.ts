/**
 * @file tests/unit/attachments/filename-sanitizer.test.ts
 * @description Unit tests for sanitizeFilename utility (DEC-915 / review Issues 8, 20).
 */

import { describe, it, expect } from 'vitest';
import { sanitizeFilename } from '../../../src/modules/attachments/index.js';

describe('sanitizeFilename', () => {
  it('returns safe filenames unchanged', () => {
    expect(sanitizeFilename('hello.txt')).toBe('hello.txt');
  });

  it('strips CR and LF characters to prevent header injection', () => {
    expect(sanitizeFilename('hello\r\nworld.txt')).toBe('helloworld.txt');
  });

  it('strips horizontal tab characters', () => {
    expect(sanitizeFilename('hello\tworld.txt')).toBe('helloworld.txt');
  });

  it('strips null bytes', () => {
    expect(sanitizeFilename('hello\0world.txt')).toBe('helloworld.txt');
  });

  it('trims leading and trailing whitespace', () => {
    expect(sanitizeFilename(' padded.txt ')).toBe('padded.txt');
  });

  it('truncates oversized filenames to 255 characters', () => {
    const result = sanitizeFilename('a'.repeat(300));
    expect(result).toHaveLength(255);
    expect(result).toBe('a'.repeat(255));
  });

  it('throws when given an empty string', () => {
    expect(() => sanitizeFilename('')).toThrow('Filename empty');
  });

  it('throws when given only spaces', () => {
    expect(() => sanitizeFilename('   ')).toThrow('Filename empty');
  });

  it('throws when input contains only control characters', () => {
    expect(() => sanitizeFilename('\r\n\t\0')).toThrow('Filename empty');
  });

  it('strips control characters first and then truncates to 255 characters', () => {
    const underLimitAfterStrip = sanitizeFilename('a\r\n'.repeat(200));
    expect(underLimitAfterStrip).toHaveLength(200);
    expect(underLimitAfterStrip).toBe('a'.repeat(200));

    const overLimitAfterStrip = sanitizeFilename('a\r\n'.repeat(300));
    expect(overLimitAfterStrip).toHaveLength(255);
    expect(overLimitAfterStrip).toBe('a'.repeat(255));
  });
});
