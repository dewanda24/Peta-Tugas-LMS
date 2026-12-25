import React from 'react';
import { AlertTriangle, Download, RefreshCw } from 'lucide-react';
import { exportFullBackup } from '../../db/store';
import { downloadTextFile } from '../../lib/exporter';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error instanceof Error ? error.message : String(error),
    };
  }

  componentDidCatch(error: unknown): void {
    console.error('[Peta Tugas LMS] Dashboard render error:', error);
  }

  handleExportBackup = async () => {
    try {
      const json = await exportFullBackup();
      downloadTextFile(json, `peta-tugas-lms-recovery-${new Date().toISOString().slice(0, 10)}.json`);
    } catch {
      // Ignore if IndexedDB itself failed
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-lg w-full bg-white border border-rose-200 rounded-2xl p-6 shadow-sm space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h1 className="text-base font-bold text-slate-900">Terjadi Kendala Tampilan</h1>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Tenang, data tugas, catatan, dan draf Anda tetap tersimpan di IndexedDB browser.
                </p>
              </div>
            </div>

            {this.state.errorMessage && (
              <pre className="text-[11px] bg-slate-50 border border-slate-200 rounded-xl p-3 overflow-x-auto text-slate-700 whitespace-pre-wrap">
                {this.state.errorMessage}
              </pre>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Muat Ulang Dashboard
              </button>
              <button
                type="button"
                onClick={this.handleExportBackup}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Export Backup JSON
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
