import qrcode from 'qrcode-generator';
import { CLINICAL_SHARE_PARAM, decodeClinicalShare, encodeClinicalShare, importClinicalShare, parseClinicalShare, type ClinicalSharePayload } from './clinicalShare';
import { withUpdateHold } from './swUpdate';

/**
 * Pasar el plan de un celular a otro en 1 toque (v11.4), sin servidor ni claves:
 *  - QR en pantalla (lo lee la cámara del teléfono o "Escanear QR" de KCALA): lleva el enlace de importación;
 *  - archivo .json adjunto directo en WhatsApp (navigator.share con archivos);
 *  - código de texto para copiar y pegar en "Pegar código recibido".
 * Los pasos de cocina que arma KCALA no viajan: el otro celular los vuelve a armar igual al guardar (savePlan).
 */

/** Sin los pasos "kcala" (se regeneran al guardar): el enlace y el QR quedan ~25 % más cortos. */
export function compactShare(p: ClinicalSharePayload): ClinicalSharePayload {
  return {
    ...p,
    plan: { ...p.plan, meals: p.plan.meals.map((m) => (m.cookingStepsSource === 'profesional' ? m : { ...m, cookingSteps: undefined, cookingStepsSource: undefined })) },
  };
}

/** Código para copiar y pegar (el mismo que va en el enlace). */
export const shareCode = (p: ClinicalSharePayload) => encodeClinicalShare(compactShare(p));

export const importLink = (origin: string, code: string) => `${origin}/?${CLINICAL_SHARE_PARAM}=${code}`;

export type QrLevel = 'M' | 'L';
export interface PlanQr {
  text: string;
  level: QrLevel;
  /** Cantidad de módulos por lado (21 a 177). */
  size: number;
  isDark: (row: number, col: number) => boolean;
  /** No entró con el registro de tolerancia: el QR lleva sólo plan y medicamentos. */
  withoutTolerance: boolean;
}

/** QR de un texto: con corrección M si entra (más robusto), si no L. Null si no entra ni en el más grande. */
export function makeQr(text: string): Omit<PlanQr, 'withoutTolerance'> | null {
  for (const level of ['M', 'L'] as const) {
    try {
      const qr = qrcode(0, level);
      qr.addData(text, 'Byte');
      qr.make();
      return { text, level, size: qr.getModuleCount(), isDark: (r, c) => qr.isDark(r, c) };
    } catch {
      /* no entra con este nivel */
    }
  }
  return null;
}

/** QR del plan: el enlace de importación (la cámara común del teléfono lo abre directo en KCALA). */
export async function planQr(p: ClinicalSharePayload, origin: string): Promise<PlanQr | null> {
  const full = makeQr(importLink(origin, await shareCode(p)));
  if (full) return { ...full, withoutTolerance: false };
  if (!p.tolerance.length) return null;
  const lite = makeQr(importLink(origin, await shareCode({ ...p, tolerance: [] })));
  return lite ? { ...lite, withoutTolerance: true } : null;
}

const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'clinico';

/** Archivo .json del plan (para adjuntar en WhatsApp o descargar). */
export function planFile(p: ClinicalSharePayload): File {
  return new File([JSON.stringify(p, null, 2)], `plan-kcala-${slug(p.plan.name)}.json`, { type: 'application/json' });
}

export const SHARE_FILE_TEXT = 'Abrí KCALA y tocá Importar plan';

type ShareNav = Partial<Pick<Navigator, 'share' | 'canShare'>>;
export const canShareFile = (file: File, nav: ShareNav = navigator) => {
  try {
    return typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [file] });
  } catch {
    return false;
  }
};

/** Adjunta el archivo directo (WhatsApp lo manda sin pasar por Descargas). */
export async function sharePlanFile(file: File, nav: ShareNav = navigator): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (!canShareFile(file, nav)) return 'unsupported';
  try {
    await nav.share!({ files: [file], text: SHARE_FILE_TEXT });
    return 'shared';
  } catch (err) {
    // La persona cerró el menú de compartir: no es un error.
    if ((err as Error)?.name === 'AbortError') return 'cancelled';
    return 'unsupported';
  }
}

/**
 * Lo que se pegó o escaneó: el código solo, el enlace (o el mensaje entero de WhatsApp que lo trae) o el contenido
 * del .json. Tolera saltos de línea y espacios que agregan algunos teclados al pegar.
 */
export async function payloadFromText(input: string): Promise<ClinicalSharePayload> {
  const text = input.trim();
  if (text.startsWith('{')) {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new Error('El texto pegado está incompleto. Copiá de nuevo el código entero que te mandó tu familiar.');
    }
    return parseClinicalShare(raw);
  }
  if (new RegExp(`[?&]${CLINICAL_SHARE_PARAM}=`).test(text)) return decodeClinicalShare(text.replace(new RegExp(`(${CLINICAL_SHARE_PARAM}=)\\s*`), '$1'));
  if (!text) throw new Error('No hay ningún código para pegar. Copiá el código que te mandó tu familiar y volvé a tocar "Pegar código".');
  // El código suelto dentro de un mensaje ("Te mando el plan: z…"): se prueba el más largo.
  const token = (text.match(/(?<![A-Za-z0-9_-])[zj][A-Za-z0-9_-]{30,}/g) ?? []).sort((a, b) => b.length - a.length)[0];
  if (token) {
    try {
      return await decodeClinicalShare(token);
    } catch {
      /* puede ser un código cortado en renglones: se prueba entero */
    }
  }
  return decodeClinicalShare(text.replace(/\s+/g, ''));
}

export interface ReceivedPlan {
  planName: string;
  meds: number;
}

/** Guarda el plan recibido (lo deja activo en Dieta Recetada; nunca borra registros). */
export async function importReceived(payload: ClinicalSharePayload): Promise<ReceivedPlan> {
  const { medsAdded, medsUpdated } = await withUpdateHold('importar plan recibido', () => importClinicalShare(payload));
  return { planName: payload.plan.name, meds: medsAdded + medsUpdated };
}
