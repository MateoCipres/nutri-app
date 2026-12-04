import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { db } from '../db/database';
import { addPlanFavorite, removePlanFavorite } from '../hooks/useClinical';
import { DishCard } from '../components/clinical/ClinicalToday';
import { PhraseResultView, SAFETY_EXAMPLES } from '../components/clinical/ClinicalTools';
import { canEatPhrase } from './clinicalTools';
import { guideLookup, guideSeasonings } from './foodGuide';
import { builderAlerts, builderFoods, buildCustomDish } from './mealBuilder';
import { dietCompliance } from './medications';
import { DISH_FILTERS, SNACK_MEAL_ID, dishCookingSteps, dishTags, effectiveMeals, generateDay, ideasFor, mealCatalog, mergeDay, parsePrescription } from './planGenerator';
import type { NutritionistPlan, PlanDish } from '../types/nutrition';
import { GUIDE_RESPONSE } from './__fixtures__/renalGuide';

const { plan: parsed } = parsePrescription(GUIDE_RESPONSE);
const RENAL: NutritionistPlan = { ...parsed, id: 1 };
const lunch = RENAL.meals.find((m) => m.label === 'Almuerzo')!;
const breakfast = RENAL.meals.find((m) => m.label === 'Desayuno')!;
const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const foodsOf = (d: PlanDish) => d.items.map((i) => norm(i.food));

describe('Recetario clínico: variado y 100 % de "Mejor elección"', () => {
  it('Almuerzo/Cena: 12 platos distintos con carne vacuna, pollo, pescado, cerdo, huevo y arroz/fideos/polenta', () => {
    const all = mealCatalog(RENAL, lunch);
    expect(all).toHaveLength(12);
    expect(new Set(all.map((d) => d.name)).size).toBe(12);
    const foods = all.flatMap(foodsOf).join(' | ');
    for (const f of ['carne vacuna magra', 'pollo sin piel', 'pescado', 'cerdo magro', 'huevo', 'arroz blanco', 'fideos', 'polenta']) expect(foods, f).toContain(f);
    // Cada plato: una proteína + un cereal + 2 verduras + aceite + 2–3 condimentos de la guía.
    const seas = guideSeasonings(RENAL).map(norm);
    for (const d of all) {
      expect(d.items.filter((i) => i.group === 'verdura')).toHaveLength(2);
      expect(d.items.some((i) => i.group === 'aceite')).toBe(true);
      expect(d.seasonings!.length).toBeGreaterThanOrEqual(2);
      expect(d.seasonings!.length).toBeLessThanOrEqual(3);
      for (const s of d.seasonings!) expect(seas).toContain(norm(s));
    }
    expect(all[0].name).toMatch(/^Pollo sin piel (a la plancha|al horno|al vapor|hervido) con .+ \+ arroz blanco, zapallito y zanahoria$/);
    // Filtros: todas las categorías tienen platos.
    for (const f of DISH_FILTERS) expect(all.some((d) => dishTags(d).includes(f.id)), f.label).toBe(true);
  });

  it('ningún plato tiene "Limitar o evitar" ni "Con moderación" (salvo que la persona lo active)', () => {
    for (const meal of effectiveMeals(RENAL))
      for (const d of mealCatalog(RENAL, meal))
        for (const i of d.items) {
          const hit = guideLookup(RENAL, i.food, i.group);
          expect(hit?.level, `${meal.label}: ${i.food}`).toBe('allowed');
        }
    const withMod = { ...RENAL, includeModeration: true };
    const papa = mealCatalog(withMod, lunch).find((d) => d.items.some((i) => /papa/i.test(i.food)));
    expect(papa).toBeTruthy();
    expect(dishCookingSteps(withMod, papa!).join(' ')).toMatch(/descart/i);
  });

  it('pasos numerables: porción de la guía, cocción sin sal con el aceite en crudo, y sólo los condimentos del plato', () => {
    const d = mealCatalog(RENAL, lunch)[0];
    const steps = dishCookingSteps(RENAL, d);
    expect(steps).toContain('Separá una porción de pollo sin piel: porción chica, tamaño de la palma de la mano.');
    expect(steps.some((s) => /a la plancha|al horno|al vapor|Herví/.test(s) && /sin sal/.test(s))).toBe(true);
    const seasStep = steps.find((s) => s.startsWith('Condimentá solo con'))!;
    expect(seasStep).toBe(`Condimentá solo con ${d.seasonings!.map((s) => s.toLowerCase()).join(', ').replace(/, ([^,]+)$/, ' y $1')} (de tu guía), sin sal.`);
    const others = guideSeasonings(RENAL).filter((s) => !d.seasonings!.some((x) => norm(x) === norm(s)));
    for (const o of others) expect(seasStep).not.toContain(o.toLowerCase());
    expect(steps.findIndex((s) => s.startsWith('Condimentá'))).toBeLessThan(steps.findIndex((s) => /en crudo, nunca para cocinar/.test(s)));
  });

  it('Desayuno/Merienda/Colación: hasta 8 opciones sólo con lo autorizado; "Más ideas" rota sin repetir', () => {
    const all = mealCatalog(RENAL, breakfast);
    expect(all.length).toBeGreaterThanOrEqual(4);
    expect(all.length).toBeLessThanOrEqual(8);
    expect(all.flatMap(foodsOf).every((f) => ['huevo', 'manzana', 'pera'].includes(f))).toBe(true);
    const a = ideasFor(RENAL, lunch, 3, 0).map((d) => d.name);
    const b = ideasFor(RENAL, lunch, 3, 1).map((d) => d.name);
    expect(a.filter((x) => b.includes(x))).toEqual([]);
  });
});

describe('Colación (media mañana) opcional', () => {
  it('se suma entre Desayuno y Almuerzo con fruta autorizada, y se puede sacar', () => {
    const meals = effectiveMeals(RENAL);
    expect(meals.map((m) => m.label)).toEqual(['Desayuno', 'Colación (media mañana)', 'Almuerzo', 'Merienda', 'Cena']);
    const day = generateDay(RENAL, '2026-12-04', []);
    const snack = day.find((d) => d.mealId === SNACK_MEAL_ID)!;
    expect(snack.optional).toBe(true);
    expect(['Manzana', 'Pera']).toContain(snack.items[0].food);
    expect(effectiveMeals({ ...RENAL, snack: false }).map((m) => m.id)).not.toContain(SNACK_MEAL_ID);
    // Si el médico ya indicó una colación, no se duplica.
    const withSnack = { ...RENAL, meals: [...RENAL.meals, { id: 'c', label: 'Colación', time: '10:00', components: [{ group: 'fruta' as const, label: 'Manzana' }] }] };
    expect(effectiveMeals(withSnack).filter((m) => /colaci/i.test(m.label))).toHaveLength(1);
  });

  it('marcarla o "Hoy no hice colación" no baja el cumplimiento', () => {
    const day = generateDay(RENAL, '2026-12-04', []).map((d) => (d.optional ? d : { ...d, eatenAt: '12:00' }));
    expect(dietCompliance([{ date: '2026-12-04', planId: 1, dishes: day }], '2026-12-04', '2026-12-04').pct).toBe(100);
    const skipped = day.map((d) => (d.optional ? { ...d, skipped: true } : d));
    expect(dietCompliance([{ date: '2026-12-04', planId: 1, dishes: skipped }], '2026-12-04', '2026-12-04')).toEqual({ total: 4, eaten: 4, pct: 100 });
    const eatenSnack = day.map((d) => ({ ...d, eatenAt: '10:30' }));
    expect(dietCompliance([{ date: '2026-12-04', planId: 1, dishes: eatenSnack }], '2026-12-04', '2026-12-04')).toEqual({ total: 5, eaten: 5, pct: 100 });
  });

  it('un menú ya guardado suma la colación sin tocar lo que había (comidas marcadas incluidas)', () => {
    const old = generateDay({ ...RENAL, snack: false }, '2026-12-04', []).map((d, k) => (k === 0 ? { ...d, eatenAt: '08:05' } : d));
    const merged = mergeDay(RENAL, '2026-12-04', old, [])!;
    expect(merged.map((d) => d.mealId)).toEqual(['m1', SNACK_MEAL_ID, 'm2', 'm3', 'm4']);
    for (const d of old) expect(merged).toContainEqual(d);
    expect(mergeDay(RENAL, '2026-12-04', merged, [])).toBeNull();
    // Si la saca y no la había comido, se va; si la había comido, queda.
    expect(mergeDay({ ...RENAL, snack: false }, '2026-12-04', merged, [])!.map((d) => d.mealId)).not.toContain(SNACK_MEAL_ID);
    const eaten = merged.map((d) => (d.optional ? { ...d, eatenAt: '10:40' } : d));
    expect(mergeDay({ ...RENAL, snack: false }, '2026-12-04', eaten, [])).toBeNull();
  });

  it('en Hoy: la colación tiene "Hoy no hice colación" y cada comida "Cambiar plato 🔄" y "Armar comida"', () => {
    const day = generateDay(RENAL, '2026-12-04', []);
    const html = (dish: PlanDish) =>
      renderToStaticMarkup(createElement(DishCard, { plan: RENAL, date: '2026-12-04', dish, busy: false, onEat: () => undefined, onSwap: () => undefined, onBuild: () => undefined, onSkip: dish.optional ? () => undefined : undefined }));
    const snack = html(day.find((d) => d.mealId === SNACK_MEAL_ID)!);
    expect(snack).toContain('Colación (media mañana)');
    expect(snack).toContain('Hoy no hice colación');
    expect(snack).toContain('Cambiar plato 🔄');
    const lunchHtml = html(day.find((d) => d.mealId === 'm2')!);
    expect(lunchHtml).toContain('Cambiar plato 🔄');
    expect(lunchHtml).toContain('Armar comida');
    expect(lunchHtml).not.toContain('Hoy no hice colación');
  });
});

describe('Armador libre de comidas (sólo alimentos autorizados)', () => {
  const names = (p: NutritionistPlan) => builderFoods(p).flatMap((s) => s.foods.filter((f) => !f.seasoning).map((f) => norm(f.food)));

  it('lista sólo "Mejor elección" (y "Con moderación" si está activo); nunca lo prohibido ni la base general', () => {
    const list = names(RENAL);
    expect(list).toEqual(expect.arrayContaining(['zapallito', 'zanahoria', 'cebolla', 'manzana', 'pera', 'pollo sin piel', 'pescado', 'carne vacuna magra', 'cerdo magro', 'huevo', 'arroz blanco', 'fideos', 'polenta']));
    for (const no of ['papa', 'batata', 'lacteos', 'legumbres', 'fiambres', 'embutidos', 'frituras', 'gaseosas cola', 'banana', 'leche', 'queso']) expect(list, no).not.toContain(no);
    // 🔴 se muestran aparte, nunca como opción.
    const meats = builderFoods(RENAL).find((s) => /carnes/i.test(s.title))!;
    expect(meats.avoid).toEqual(['fiambres', 'embutidos']);
    // 🟢 con la porción de la guía.
    expect(meats.foods.find((f) => f.food === 'Pollo sin piel')!.portion).toBe('Porción chica, tamaño de la palma de la mano');
    // 🟠 sólo activándolo, con la condición del médico.
    const mod = builderFoods({ ...RENAL, includeModeration: true }).flatMap((s) => s.foods);
    const papa = mod.find((f) => f.food === 'Papa')!;
    expect(papa.level).toBe('moderation');
    expect(papa.condition).toMatch(/hervir en abundante agua que se descarta/);
  });

  it('rechaza lo que no está autorizado', () => {
    const meal = { id: 'm2', label: 'Almuerzo', time: '13:00' };
    expect(() => buildCustomDish(RENAL, meal, [{ food: 'Fiambres' }])).toThrow(/no está autorizado/);
    expect(() => buildCustomDish(RENAL, meal, [{ food: 'Banana' }])).toThrow(/no está autorizado/);
    expect(() => buildCustomDish(RENAL, meal, [{ food: 'Papa' }])).toThrow(/no está autorizado/);
    expect(() => buildCustomDish(RENAL, meal, [{ food: 'Orégano' }])).toThrow(/al menos un alimento/);
  });

  it('una combinación propia da pasos estrictos (sólo lo elegido + agua) y alertas de procesamiento', () => {
    const meal = { id: 'm2', label: 'Almuerzo', time: '13:00' };
    const d = buildCustomDish(RENAL, meal, [{ food: 'Pollo sin piel' }, { food: 'Zapallito', grams: 120 }, { food: 'Orégano' }]);
    expect(d.custom).toBe(true);
    expect(d.name).toBe('Pollo sin piel a la plancha con orégano + zapallito');
    expect(d.items.find((i) => i.food === 'Zapallito')!.grams).toBe(120);
    const steps = dishCookingSteps(RENAL, d);
    expect(steps).toContain('Separá una porción de pollo sin piel: porción chica, tamaño de la palma de la mano.');
    expect(steps).toContain('Condimentá solo con orégano (de tu guía), sin sal.');
    const text = steps.join(' ').toLowerCase();
    for (const other of ['arroz', 'zanahoria', 'comino', 'ajo', 'limón', 'aceite']) expect(text, other).not.toContain(other);
    expect(builderAlerts(RENAL, d)).toEqual(['Sin sal agregada.']);
    // Con moderación activo: la papa trae el procesamiento del médico en las alertas y en los pasos.
    const mod = { ...RENAL, includeModeration: true };
    const withPapa = buildCustomDish(mod, meal, [{ food: 'Carne vacuna magra' }, { food: 'Papa' }]);
    expect(builderAlerts(mod, withPapa).join(' ')).toMatch(/Papa: .*descart/i);
    expect(dishCookingSteps(mod, withPapa).join(' ')).toMatch(/descart/i);
  });

  it('favoritos en IndexedDB: se guardan y se borran sin tocar otros datos', async () => {
    await db.open();
    const before = await db.planDays.count();
    const id = (await addPlanFavorite(1, 'Mi pollo', [{ food: 'Pollo sin piel' }, { food: 'Zapallito', grams: 120 }])) as number;
    expect(await db.planFavorites.get(id)).toMatchObject({ planId: 1, name: 'Mi pollo', picks: [{ food: 'Pollo sin piel' }, { food: 'Zapallito', grams: 120 }] });
    await removePlanFavorite(id);
    expect(await db.planFavorites.count()).toBe(0);
    expect(await db.planDays.count()).toBe(before);
  });
});

describe('Semáforo en pantalla', () => {
  it('desglosa cada ingrediente con su luz y muestra el veredicto global', () => {
    expect(SAFETY_EXAMPLES).toContain('dos tomates a la mañana');
    const html = renderToStaticMarkup(createElement(PhraseResultView, { result: canEatPhrase('una porción de arroz y pollo sin piel', RENAL)! }));
    expect(html).toContain('data-status="permitido"');
    expect(html).toContain('🟢 Arroz blanco (una porción)');
    expect(html).toContain('🟢 Pollo sin piel');
    expect(html).toContain('Sí, puede comerlo (todos los ingredientes están permitidos)');
  });
});
