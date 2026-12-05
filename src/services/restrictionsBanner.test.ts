import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BANNER_COLLAPSE_CHARS, restrictionsBanner } from './clinicalTools';
import { RestrictionsBannerView } from '../components/clinical/ClinicalTools';

const LONG = {
  noAddedSalt: true,
  sodiumMg: 2000,
  prohibited: ['fiambres', 'embutidos', 'caldos en cubo', 'sal light', 'enlatados', 'quesos duros', 'snacks', 'aceitunas', 'salchichas', 'banana'],
};
const render = (expanded: boolean, plan = LONG) => renderToStaticMarkup(createElement(RestrictionsBannerView, { model: restrictionsBanner(plan)!, expanded, onToggle: () => undefined }));

describe('Cartel de restricciones en Hoy', () => {
  it('lista larga: arranca colapsado a 2 líneas con "Ver todas las reglas del médico (X)"', () => {
    const model = restrictionsBanner(LONG)!;
    expect(model.text.length).toBeGreaterThan(BANNER_COLLAPSE_CHARS);
    expect(model.collapsible).toBe(true);
    // Sal + sodio + cada alimento salado a evitar (la banana no es una regla de sal).
    expect(model.rules).toEqual([
      'Sin sal agregada',
      'Sodio máx. 2000 mg/día',
      'Evitar fiambres',
      'Evitar embutidos',
      'Evitar caldos en cubo',
      'Evitar sal light',
      'Evitar enlatados',
      'Evitar quesos duros',
      'Evitar snacks',
      'Evitar aceitunas',
      'Evitar salchichas',
    ]);
    const html = render(false);
    expect(html).toContain('line-clamp-2');
    expect(html).toContain('🧂 Sin sal agregada');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('Ver todas las reglas del médico (11)');
    expect(html).toContain('data-expanded="false"');
    expect(html).not.toContain('<li>');
  });

  it('desplegado: una regla por renglón, sin recorte, y el botón para volver a colapsar', () => {
    const html = render(true);
    expect(html).not.toContain('line-clamp-2');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('Ver menos');
    expect(html).toContain('data-expanded="true"');
    expect(html.match(/<li>/g)).toHaveLength(11);
    expect(html).toContain('<li>🧂 Sin sal agregada</li>');
    expect(html).toContain('<li>• Evitar salchichas</li>');
  });

  it('cartel corto: entra entero, sin recorte ni botón', () => {
    const short = { noAddedSalt: true, prohibited: ['fiambres'] };
    expect(restrictionsBanner(short)!.collapsible).toBe(false);
    const html = render(false, short as typeof LONG);
    expect(html).not.toContain('line-clamp-2');
    expect(html).not.toContain('<button');
    expect(html).toContain('🧂 Sin sal agregada • Evitar: fiambres');
    expect(restrictionsBanner({ noAddedSalt: false, prohibited: ['fiambres'] })).toBeNull();
  });
});
