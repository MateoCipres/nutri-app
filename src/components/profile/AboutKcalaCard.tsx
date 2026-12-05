import { useState } from 'react';
import { APP_VERSION, APP_VERSION_LABEL } from '../../version';
import { Check, Copy, Github, Link2, Mail, Smartphone } from 'lucide-react';

export const APP_URL = 'https://nutri-app-nine-phi.vercel.app';
const CONTACT_EMAIL = 'mateocipres7@gmail.com';
const GITHUB_URL = 'https://github.com/MateoCipres';

const SHARE_TEXT =
  'Te paso KCALA, la app para contar calorías, macros y entrenos. Es gratis y funciona sin internet. ' +
  'Instalala: en Android, Chrome → ⋮ → "Agregar a pantalla de inicio"; en iPhone, Safari → Compartir → "Agregar a inicio". ' +
  'Tus datos quedan guardados solo en tu celular.';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Respaldo para navegadores sin portapapeles moderno (http en red local, WebViews viejas).
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  }
}

/** Autoría, contacto y botón para compartir la app con la familia. */
export function AboutKcalaCard() {
  const [status, setStatus] = useState<string | null>(null);
  const [emailCopied, setEmailCopied] = useState(false);

  async function share() {
    setStatus(null);
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: 'KCALA', text: SHARE_TEXT, url: APP_URL });
        setStatus('¡Listo! Gracias por compartir KCALA.');
        return;
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') return; // el usuario cerró el menú
      }
    }
    const copied = await copyText(`${SHARE_TEXT}\n${APP_URL}`);
    window.open(`https://wa.me/?text=${encodeURIComponent(`${SHARE_TEXT}\n${APP_URL}`)}`, '_blank', 'noopener');
    setStatus(copied ? 'Link copiado. Se abrió WhatsApp para enviarlo.' : 'Se abrió WhatsApp para enviar el link.');
  }

  async function copyLink() {
    setStatus((await copyText(APP_URL)) ? 'Link copiado al portapapeles.' : `Copiá este link: ${APP_URL}`);
  }

  async function copyEmail() {
    if (await copyText(CONTACT_EMAIL)) {
      setEmailCopied(true);
      setTimeout(() => setEmailCopied(false), 2000);
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-[#333333] bg-[#262626] p-4" aria-label="Acerca de KCALA">
      <div>
        <h2 className="text-base font-bold text-cream">© 2026 KCALA · Creado por Mateo Ciprés</h2>
        <p className="text-sm text-creamMuted">Desarrollador Full-Stack · Reconquista, Santa Fe, Argentina</p>
        <p className="mt-1 text-xs font-semibold text-golden tabular-nums">Versión {APP_VERSION} · {APP_VERSION_LABEL}</p>
      </div>

      <div className="space-y-2">
        <a href={GITHUB_URL} target="_blank" rel="noreferrer" className="btn-secondary w-full justify-start">
          <Github size={18} className="shrink-0 text-golden" />
          <span className="min-w-0 truncate">github.com/MateoCipres</span>
        </a>
        <div className="flex gap-2">
          <a href={`mailto:${CONTACT_EMAIL}`} className="btn-secondary min-w-0 flex-1 justify-start">
            <Mail size={18} className="shrink-0 text-golden" />
            <span className="min-w-0 truncate">{CONTACT_EMAIL}</span>
          </a>
          <button type="button" className="btn-secondary w-11 shrink-0 px-0" onClick={copyEmail} aria-label="Copiar email">
            {emailCopied ? <Check size={18} className="text-golden" /> : <Copy size={18} />}
          </button>
        </div>
      </div>

      <div className="space-y-2">
        <button type="button" className="btn-primary min-h-[52px] w-full text-base" onClick={share}>
          📲 Compartir KCALA por WhatsApp
        </button>
        <button type="button" className="btn-secondary w-full" onClick={copyLink}>
          <Link2 size={18} /> Copiar link
        </button>
        {status && (
          <p className="text-sm text-golden" role="status">
            {status}
          </p>
        )}
      </div>

      <div className="rounded-xl bg-[#1C1C1C] p-3 text-sm">
        <p className="flex items-center gap-2 font-semibold text-cream">
          <Smartphone size={18} className="text-golden" /> Cómo instalarla
        </p>
        <ul className="mt-2 space-y-1.5 text-creamMuted">
          <li>
            <span className="font-semibold text-cream">Android:</span> abrí el link en Chrome → menú ⋮ → <span className="text-cream">Agregar a pantalla de inicio</span>.
          </li>
          <li>
            <span className="font-semibold text-cream">iPhone:</span> abrí el link en Safari → botón Compartir → <span className="text-cream">Agregar a inicio</span>.
          </li>
          <li>Cada persona guarda sus propios datos en su celular: nadie ve tus comidas, tu peso ni tus entrenos.</li>
        </ul>
      </div>
    </section>
  );
}
