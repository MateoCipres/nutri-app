import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Copy, Download, RotateCcw, TriangleAlert } from 'lucide-react';
import { createBackup, db } from '../../db/database';
import { backupFileName, redactSecrets } from '../../services/backupService';

interface State {
  error: Error | null;
  componentStack: string;
  status: string | null;
}

/** Reporte técnico sin datos sensibles (nunca incluye la API Key). */
export function buildErrorReport(error: Error, componentStack: string): string {
  const stack = (error.stack ?? '').split('\n').slice(0, 8).join('\n');
  const comp = componentStack.trim().split('\n').slice(0, 6).join('\n');
  let schema = 'desconocida';
  try {
    schema = String(db.verno);
  } catch {
    /* la base no abrió */
  }
  return redactSecrets(
    [
      'KCALA · reporte técnico',
      `Fecha: ${new Date().toISOString()}`,
      `Error: ${error.name}: ${error.message}`,
      `Esquema Dexie: v${schema}`,
      `Navegador: ${navigator.userAgent}`,
      `Pantalla: ${screen.width}x${screen.height} · ventana ${window.innerWidth}x${window.innerHeight} · DPR ${window.devicePixelRatio}`,
      `Ruta: ${location.pathname}`,
      '',
      'Stack:',
      stack,
      '',
      'Componentes:',
      comp,
    ].join('\n'),
  );
}

/** Pantalla de recuperación ante un error de renderizado: reintentar, salvar los datos o copiar el reporte. */
export class GlobalErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, componentStack: '', status: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    this.setState({ componentStack: info.componentStack ?? '' });
    console.error('[KCALA] Error de renderizado', error);
  }

  private retry = () => this.setState({ error: null, componentStack: '', status: null });

  private emergencyBackup = async () => {
    try {
      const backup = await createBackup();
      const file = new File([JSON.stringify(backup, null, 2)], backupFileName(), { type: 'application/json' });
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.setState({ status: `Respaldo descargado (${file.name}). Tus datos están a salvo.` });
    } catch (err) {
      this.setState({ status: `No se pudo leer la base: ${(err as Error).message}. No borres los datos del navegador.` });
    }
  };

  private copyReport = async () => {
    const text = buildErrorReport(this.state.error!, this.state.componentStack);
    try {
      await navigator.clipboard.writeText(text);
      this.setState({ status: 'Reporte copiado. Pegalo en un mensaje a Mateo.' });
    } catch {
      this.setState({ status: 'No se pudo copiar automáticamente.' });
    }
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 bg-charcoal px-5 text-cream">
        <p className="text-base font-black tracking-[0.18em] text-golden">KCALA</p>
        <div className="rounded-2xl border border-line bg-surface p-5">
          <TriangleAlert size={32} className="text-golden" />
          <h1 className="mt-3 text-xl font-extrabold">Algo se trabó</h1>
          <p className="mt-1 text-sm text-creamMuted">
            La pantalla tuvo un error inesperado. Tus datos siguen guardados en el celular. Probá reintentar; si vuelve a pasar, descargá un respaldo de emergencia.
          </p>
          <p className="mt-3 break-words rounded-xl bg-charcoal p-3 font-mono text-xs text-creamMuted">{redactSecrets(this.state.error.message)}</p>
          <div className="mt-4 grid gap-2">
            <button type="button" className="btn-primary" onClick={this.retry}>
              <RotateCcw size={18} /> Reintentar
            </button>
            <button type="button" className="btn-secondary" onClick={this.emergencyBackup}>
              <Download size={18} /> Exportar backup de emergencia
            </button>
            <button type="button" className="btn-secondary" onClick={this.copyReport}>
              <Copy size={18} /> Copiar reporte técnico
            </button>
          </div>
          {this.state.status && (
            <p role="status" className="mt-3 text-sm text-golden">
              {this.state.status}
            </p>
          )}
        </div>
      </div>
    );
  }
}
