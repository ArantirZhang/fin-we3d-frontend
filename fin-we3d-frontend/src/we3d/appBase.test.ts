import { describe, expect, test } from 'bun:test';

import { appBase, appUrl } from './appBase';

// The load-bearing property: at the app's own origin every route must yield
// "", so `appUrl(x) === x` and nothing about standalone serving changes. The
// prefix cases are what make a westack external-app mount work.
describe('appBase', () => {
  // `about:blank` reports a `pathname` of the bare string "blank", which is
  // what happy-dom gives a test by default. Treating a non-absolute pathname
  // as a prefix produced "blank/Siemens_138.vpk" and broke SceneLayer's test.
  test('yields "" for a pathname that is not an absolute path', () => {
    expect(appBase('blank')).toBe('');
    expect(appBase('about:blank')).toBe('');
    expect(appBase('')).toBe('');
  });

  test('yields "" for every path the app serves at its own origin', () => {
    expect(appBase('/')).toBe('');
    expect(appBase('')).toBe('');
    expect(appBase('/bms')).toBe('');
    expect(appBase('/bms/')).toBe('');
    expect(appBase('/editor')).toBe('');
    expect(appBase('/editor/')).toBe('');
  });

  test('derives the prefix when mounted under one', () => {
    expect(appBase('/apps/fin-we3d/')).toBe('/apps/fin-we3d');
    expect(appBase('/apps/fin-we3d')).toBe('/apps/fin-we3d');
    expect(appBase('/apps/fin-we3d/bms')).toBe('/apps/fin-we3d');
    expect(appBase('/apps/fin-we3d/bms/')).toBe('/apps/fin-we3d');
    expect(appBase('/apps/fin-we3d/editor')).toBe('/apps/fin-we3d');
  });

  test('handles a nested prefix', () => {
    expect(appBase('/a/b/c/bms')).toBe('/a/b/c');
    expect(appBase('/a/b/c/')).toBe('/a/b/c');
  });

  // Documented limitation, pinned so the failure is legible rather than
  // mysterious if someone ever mounts the app at a prefix whose last segment
  // is one of its own route names.
  test('mis-derives the event page when the prefix ends in a route name', () => {
    expect(appBase('/apps/bms/')).toBe('/apps'); // ← wrong, and known
    expect(appBase('/apps/bms/bms')).toBe('/apps/bms'); // the /bms route is fine
  });
});

describe('appUrl', () => {
  test('is the identity at the app\'s own origin', () => {
    expect(appUrl('/niLang/We3D_ra.js', '/bms')).toBe('/niLang/We3D_ra.js');
    expect(appUrl('/Siemens_138.vpk', '/')).toBe('/Siemens_138.vpk');
  });

  test('prefixes when mounted under a path', () => {
    expect(appUrl('/niLang/We3D_ra.js', '/apps/fin-we3d/bms'))
      .toBe('/apps/fin-we3d/niLang/We3D_ra.js');
    expect(appUrl('/Siemens_138.vpk', '/apps/fin-we3d/bms'))
      .toBe('/apps/fin-we3d/Siemens_138.vpk');
  });
});
