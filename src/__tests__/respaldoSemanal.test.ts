import { describe, expect, it } from 'vitest';
import { daysAgoLabel, fileBackupDue, FILE_BACKUP_EVERY_MS, KEY_FILE_AT, lastFileBackupAt, markFileBackup, onAutoBackup, snoozeFileBackup, type AutoBackupEvent } from '../services/autoBackup';

const DAY = 24 * 60 * 60 * 1000;
const fakeStore = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe('Bloque 2 — recordatorio semanal de guardar el respaldo fuera del celular', () => {
  const now = Date.UTC(2026, 11, 10, 12);

  it('no molesta recién instalada (sin datos de verdad)', () => {
    expect(fileBackupDue(3, now, fakeStore())).toBe(false);
  });

  it('con datos y sin ninguna copia guardada, toca', () => {
    expect(fileBackupDue(40, now, fakeStore())).toBe(true);
  });

  it('una copia de hace 6 días no toca; de hace 7, sí', () => {
    const s = fakeStore();
    s.setItem(KEY_FILE_AT, String(now - 6 * DAY));
    expect(fileBackupDue(40, now, s)).toBe(false);
    s.setItem(KEY_FILE_AT, String(now - 7 * DAY));
    expect(fileBackupDue(40, now, s)).toBe(true);
  });

  it('"Ahora no" lo apaga una semana; guardar la copia lo apaga y anota la fecha', () => {
    const s = fakeStore();
    snoozeFileBackup(now, FILE_BACKUP_EVERY_MS, s);
    expect(fileBackupDue(40, now + 6 * DAY, s)).toBe(false);
    expect(fileBackupDue(40, now + 7 * DAY, s)).toBe(true);
    const seen: AutoBackupEvent[] = [];
    const off = onAutoBackup((e) => seen.push(e));
    markFileBackup(now + 7 * DAY, s);
    off();
    expect(lastFileBackupAt(s)).toBe(now + 7 * DAY);
    expect(fileBackupDue(40, now + 8 * DAY, s)).toBe(false);
    expect(seen).toEqual([{ kind: 'file', at: now + 7 * DAY }]);
  });

  it('"último respaldo hace X días"', () => {
    expect(daysAgoLabel(null, now)).toBe('todavía no se hizo');
    expect(daysAgoLabel(now - 2 * 60 * 60 * 1000, now)).toBe('hoy');
    expect(daysAgoLabel(now - DAY, now)).toBe('hace 1 día');
    expect(daysAgoLabel(now - 9 * DAY, now)).toBe('hace 9 días');
  });
});
