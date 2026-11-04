import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  companyMediaKey, mediaAbsPath, mediaDirFor, mediaFileFor, personMediaKey, safeMediaKey,
} from '../../src/media/paths.js';

describe('safeMediaKey', () => {
  it('lowercases and hyphenates punctuation', () => {
    expect(safeMediaKey('Acme, Inc.')).toBe('acme-inc');
  });

  it('strips path separators so a key cannot escape the media directory', () => {
    expect(safeMediaKey('../../etc/passwd')).toBe('etc-passwd');
    expect(safeMediaKey('..')).toBe('unknown');
    expect(safeMediaKey('/')).toBe('unknown');
  });

  it('falls back to "unknown" for an empty or unusable key', () => {
    expect(safeMediaKey('')).toBe('unknown');
    expect(safeMediaKey('   ')).toBe('unknown');
    expect(safeMediaKey('!!!')).toBe('unknown');
  });

  it('bounds the length', () => {
    expect(safeMediaKey('a'.repeat(200))).toHaveLength(80);
  });

  it('keeps a uuid-shaped id intact', () => {
    expect(safeMediaKey('per_9f8c1d2e-3a4b-5c6d-7e8f-9a0b1c2d3e4f'))
      .toBe('per_9f8c1d2e-3a4b-5c6d-7e8f-9a0b1c2d3e4f');
  });
});

describe('media file layout', () => {
  it('puts people and companies in separate directories', () => {
    expect(mediaDirFor('person')).toBe('media/people');
    expect(mediaDirFor('company')).toBe('media/companies');
    expect(mediaFileFor('person', 'dana-reed')).toBe('media/people/dana-reed.png');
    expect(mediaFileFor('company', 'acme')).toBe('media/companies/acme.png');
  });

  it('resolves an absolute path under the data dir', () => {
    expect(mediaAbsPath('/data', 'media/people/dana-reed.png'))
      .toBe(path.join('/data', 'media', 'people', 'dana-reed.png'));
  });

  it('resolves to the media directory even for a hostile key', () => {
    const file = mediaFileFor('company', '../../etc/passwd');
    const abs = mediaAbsPath('/data', file);
    expect(abs).toBe('/data/media/companies/etc-passwd.png');
  });
});

describe('mediaAbsPath containment', () => {
  it('refuses traversal and absolute paths', () => {
    expect(() => mediaAbsPath('/data', '../../../.ssh/id_rsa')).toThrow(/outside the media folder/);
    expect(() => mediaAbsPath('/data', 'media/../state.json')).toThrow(/outside the media folder/);
    expect(() => mediaAbsPath('/data', '/etc/passwd')).toThrow(/outside the media folder/);
    expect(() => mediaAbsPath('/data', 'media-evil/x.png')).toThrow(/outside the media folder/);
  });

  it('allows a file under media', () => {
    expect(mediaAbsPath('/data', 'media/people/dana.png')).toBe('/data/media/people/dana.png');
  });
});

describe('media keys per entity', () => {
  it('keys a person by profile slug', () => {
    expect(personMediaKey('Dana-Reed')).toBe('dana-reed');
  });

  it('keys a company by its normalized name, the same way from a campaign or a job posting', () => {
    expect(companyMediaKey('Acme')).toBe('acme');
    expect(companyMediaKey('Acme')).toBe(companyMediaKey(' Acme '));
  });
});
