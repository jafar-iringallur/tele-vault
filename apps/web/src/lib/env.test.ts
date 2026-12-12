import { describe, expect, it } from 'vitest';
import { normaliseServer } from './env';

describe('normaliseServer', () => {
  it('adds https and drops paths', () => {
    expect(normaliseServer('my-vault.workers.dev')).toBe('https://my-vault.workers.dev');
    expect(normaliseServer(' https://a.example.com/some/path/ ')).toBe('https://a.example.com');
    expect(normaliseServer('http://192.168.1.5:8787')).toBe('http://192.168.1.5:8787');
  });
  it('rejects junk', () => {
    expect(normaliseServer('')).toBeNull();
    expect(normaliseServer('hello')).toBeNull();
  });
});
