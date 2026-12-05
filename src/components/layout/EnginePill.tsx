/** Motivo corto, en castellano, de por qué se usó el motor offline (el código técnico queda en el title). */
/** Por qué Google rechazó la clave (lo detecta /api/*: nunca incluye la clave). */
const GEMINI_WHY: Record<string, string> = {
  key_leaked: 'Google bloqueó la clave por estar publicada',
  api_off: 'la API de Gemini no está activada en ese proyecto',
  api_blocked: 'la clave no tiene permitido usar Gemini',
  key_restricted: 'la clave está restringida a un sitio o app',
  key_invalid: 'clave inválida',
  region: 'región no habilitada',
};

export function fallbackLabel(reason?: string | null): string | null {
  if (!reason) return null;
  if (reason === 'offline') return 'sin conexión';
  if (reason === 'network') return 'sin red';
  if (reason === 'missing_key') return 'falta la clave en el servidor';
  if (reason === 'timeout') return 'Gemini tardó demasiado';
  if (reason === 'rate_limit') return 'demasiados pedidos';
  if (reason === 'schema_error' || reason === 'invalid') return 'respuesta inválida';
  const g = reason.match(/^gemini_http_(\d+)(?:_(\w+))?$/);
  if (g) return g[2] && GEMINI_WHY[g[2]] ? `Gemini ${g[1]}: ${GEMINI_WHY[g[2]]}` : `Gemini ${g[1]}`;
  const h = reason.match(/^http_(\d+)$/);
  if (h) return `servidor ${h[1]}`;
  return reason.replace(/_/g, ' ');
}

/** Píldora discreta en la revisión: quién entendió la frase (IA del servidor o motor offline del celular) y, si fue offline, por qué. */
export function EnginePill({ engine, reason }: { engine: 'ia' | 'local'; reason?: string | null }) {
  const why = engine === 'local' ? fallbackLabel(reason) : null;
  return (
    <span className="inline-flex max-w-full flex-wrap items-center justify-end gap-1.5">
      <span
        data-testid="engine-pill"
        data-engine={engine}
        className={`inline-flex min-w-[6.75rem] shrink-0 items-center justify-center rounded-full px-2.5 py-1 text-xs font-bold transition-[background-color,color] duration-300 ease-soft ${engine === 'ia' ? 'bg-golden/20 text-accent' : 'bg-surface text-creamMuted'}`}
      >
        {engine === 'ia' ? '✨ IA Gemini' : '⚡ Offline'}
      </span>
      {why && (
        <span data-testid="fallback-reason" title={reason ?? undefined} className="break-words text-xs text-creamMuted">
          ({why})
        </span>
      )}
    </span>
  );
}
