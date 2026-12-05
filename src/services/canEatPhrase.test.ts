import { describe, expect, it } from 'vitest';
import { parsePrescription } from './planGenerator';
import { canEatPhrase, splitPhrase } from './clinicalTools';
import { GUIDE_RESPONSE } from './__fixtures__/renalGuide';

/** Guía renal + tomate con cuidado por potasio, milanesas industriales o fritas a evitar y quesos duros/rallados. */
const guide = GUIDE_RESPONSE.guiaPorGrupos.map((g) => {
  if (g.grupo === 'Verduras y hortalizas')
    return { ...g, conModeracion: [...g.conModeracion, { alimento: 'tomate', condicion: 'pelado y sin semillas; moderar cantidad si el potasio está alto' }] };
  if (g.grupo === 'Carnes, pescados y huevos') return { ...g, evitar: [...g.evitar, { alimento: 'milanesas industriales o fritas', motivo: null }] };
  if (g.grupo === 'Lácteos') return { ...g, evitar: [{ alimento: 'quesos duros/rallados', motivo: 'tienen fósforo y sodio' }] };
  return g;
});
const { plan } = parsePrescription({ ...GUIDE_RESPONSE, guiaPorGrupos: guide });

const part = (r: ReturnType<typeof canEatPhrase>, label: RegExp) => r!.parts.find((p) => label.test(p.label));

describe('splitPhrase: frases naturales', () => {
  it('saca cantidades y momentos del día', () => {
    expect(splitPhrase('Dos tomates a la mañana')).toEqual([{ text: 'tomates', amount: 'dos' }]);
    expect(splitPhrase('una porción de arroz y una milanesa')).toEqual([{ text: 'arroz', amount: 'una porción' }, { text: 'milanesa' }]);
  });
  it('separa por conectores y comas pero conserva "sin sal", "sin piel", "en lata" y "frita"', () => {
    expect(splitPhrase('pollo sin piel con zapallito y orégano').map((s) => s.text)).toEqual(['pollo sin piel', 'zapallito', 'oregano']);
    expect(splitPhrase('atún en lata, galletitas sin sal más té para la cena').map((s) => s.text)).toEqual(['atun en lata', 'galletitas sin sal', 'te']);
    expect(splitPhrase('milanesa frita al horno').map((s) => s.text)).toEqual(['milanesa frita']);
    expect(splitPhrase('fideos integrales hervidos con queso rallado').map((s) => s.text)).toEqual(['fideos integrales', 'queso rallado']);
  });
});

describe('canEatPhrase: semáforo por ingrediente + veredicto global', () => {
  it('"dos tomates a la mañana" → tomate 🟠 con advertencia de potasio', () => {
    const r = canEatPhrase('dos tomates a la mañana', plan)!;
    expect(r.status).toBe('moderacion');
    expect(r.title).toBe('Con cuidado / Procesamiento especial');
    expect(r.parts).toHaveLength(1);
    const t = r.parts[0];
    expect(t.label).toBe('Tomate');
    expect(t.amount).toBe('dos');
    expect(t.status).toBe('moderacion');
    expect(t.indication).toBe('Con cuidado (potasio): pelado y sin semillas; moderar cantidad si el potasio está alto.');
  });

  it('"una porción de arroz y una milanesa" → arroz 🟢, milanesa 🔴 y global 🔴', () => {
    const r = canEatPhrase('una porción de arroz y una milanesa', plan)!;
    expect(r.status).toBe('prohibido');
    expect(r.title).toBe('NO recomendado así como está (tiene un alimento a evitar)');
    const arroz = part(r, /^Arroz/)!;
    expect(arroz.label).toBe('Arroz blanco');
    expect(arroz.status).toBe('permitido');
    expect(arroz.indication).toBe('Mejor elección (permitido).');
    const mila = part(r, /^Milanesa/)!;
    expect(mila.status).toBe('prohibido');
    expect(mila.indication).toBe('Evitar milanesas industriales o fritas.');
    // La alternativa casera sale sólo de la guía: sus carnes, su porción y sus cocciones.
    expect(mila.extra.join(' ')).toMatch(/^Si es casera de pollo sin piel, carne vacuna magra o cerdo magro \(porción chica, tamaño de la palma de la mano\), hacela .*sin sal y sin rebozados comerciales\.$/);
    expect(mila.extra.join(' ')).not.toMatch(/pescado|huevo/);
  });

  it('"pollo sin piel con zapallito y oregano" → los 3 🟢 y global 🟢', () => {
    const r = canEatPhrase('pollo sin piel con zapallito y oregano', plan)!;
    expect(r.parts.map((p) => [p.label, p.status])).toEqual([
      ['Pollo sin piel', 'permitido'],
      ['Zapallito', 'permitido'],
      ['Orégano', 'permitido'],
    ]);
    expect(r.status).toBe('permitido');
    expect(r.title).toBe('Sí, puede comerlo (todos los ingredientes están permitidos)');
    expect(part(r, /^Pollo/)!.extra).toEqual(['Porción: porción chica, tamaño de la palma de la mano.']);
  });

  it('un ingrediente que no figura → 🟡 revisar (aunque el resto sea verde o naranja)', () => {
    const r = canEatPhrase('arroz con tomate y palta', plan)!;
    expect(part(r, /^Palta/)!.status).toBe('no-figura');
    expect(r.status).toBe('no-figura');
    expect(r.title).toBe('Revisar antes de comer (hay un ingrediente que no figura en la guía)');
  });

  it('respeta los modificadores clínicos: queso rallado, pollo frito, pollo con piel, con sal', () => {
    expect(canEatPhrase('fideos con queso rallado', plan)!.parts.map((p) => p.status)).toEqual(['permitido', 'prohibido']);
    expect(canEatPhrase('pollo frito', plan)!.parts[0].indication).toMatch(/^Evitar .*frit/);
    expect(canEatPhrase('pollo con piel', plan)!.parts[0]).toMatchObject({ status: 'prohibido', indication: 'Tu guía indica pollo sin piel: así como está, no.' });
    expect(canEatPhrase('arroz con sal', plan)!.status).toBe('prohibido');
    expect(canEatPhrase('arroz integral', plan)!.status).toBe('no-figura');
  });

  it('sinónimos argentinos sólo para restringir, con las tildes que escribió la persona', () => {
    const { plan: renal } = parsePrescription(GUIDE_RESPONSE); // "quesos duros/fundidos", sin "rallado"
    const q = canEatPhrase('fideos con queso rallado', renal)!;
    expect(q.parts[1]).toMatchObject({ label: 'Queso rallado', status: 'prohibido' });
    expect(q.parts[1].indication).toMatch(/queso rallado entra en "quesos duros\/fundidos"/);
    expect(canEatPhrase('pan con salame', renal)!.parts[1].status).toBe('prohibido');
    expect(canEatPhrase('leche con café', renal)!.parts[1].label).toBe('Café');
  });

  it('texto vacío o sólo relleno → sin resultado', () => {
    expect(canEatPhrase('', plan)).toBeNull();
    expect(canEatPhrase('dos a la mañana', plan)).toBeNull();
  });
});
