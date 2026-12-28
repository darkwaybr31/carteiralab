import { useState } from 'react';
import { api } from '../api/client';

/** Downloads the reports of every B3 company and fund. */
export function CvmSyncButton({ onDone, onNotify }: { onDone: () => void; onNotify: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);

  const sync = async () => {
    setBusy(true);
    try {
      const res = await api.syncCvmData();
      const saved = res.synced_tickers.length + res.synced_fiis.length;
      onNotify(
        saved > 0
          ? `Balanços atualizados: ${res.synced_tickers.length} ações e ${res.synced_fiis.length} fundos.`
          : (res.warnings[0] ?? 'A CVM não trouxe balanços novos.')
      );
      onDone();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'A CVM não respondeu. Tente de novo em alguns minutos.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={sync}
      disabled={busy}
      title="Baixa os balanços de todas as empresas e fundos da B3. Leva cerca de 30 segundos."
      className="btn"
    >
      {busy ? 'Baixando balanços...' : 'Atualizar balanços (CVM)'}
    </button>
  );
}
