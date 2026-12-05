import { describe, expect, it } from 'vitest';
import { createTapGuard } from './tapGuard';

describe('Anti doble toque', () => {
  it('ignora el segundo toque dentro de 1,2 s y acepta uno deliberado después', () => {
    let t = 1000;
    const ok = createTapGuard(1200, () => t);
    expect(ok('agua-200')).toBe(true);
    t += 150;
    expect(ok('agua-200')).toBe(false);
    expect(ok('mate-100')).toBe(true); // otro botón no se bloquea
    t += 1300;
    expect(ok('agua-200')).toBe(true);
  });

  it('por defecto (450 ms) frena el doble toque pero deja sumar vasos a ritmo humano', () => {
    let t = 0;
    const ok = createTapGuard(undefined, () => t);
    expect(ok('agua-250')).toBe(true);
    t += 200;
    expect(ok('agua-250')).toBe(false);
    t += 400;
    expect(ok('agua-250')).toBe(true);
  });
});
