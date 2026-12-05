/** Píldora discreta en la revisión: quién entendió la frase (IA del servidor o motor offline del celular). */
export function EnginePill({ engine }: { engine: 'ia' | 'local' }) {
  return (
    <span
      data-testid="engine-pill"
      data-engine={engine}
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-xs font-bold ${engine === 'ia' ? 'border-golden/70 text-golden' : 'border-line text-creamMuted'}`}
    >
      {engine === 'ia' ? '✨ IA Gemini' : '⚡ Offline'}
    </span>
  );
}
