import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { TaxReportResponse } from '../types';
import { pageHref } from '../utils/navigation';
import { TaxPay } from './TaxPay';
import { TaxResults } from './TaxResults';
import { TaxReturn } from './TaxReturn';
import { Choice } from './Ui';

export type TaxTab = 'taxes' | 'tax_results' | 'tax_return';
type Custody = 'nacional' | 'exterior';

interface TaxesPageProps {
  tab: TaxTab;
  portfolioVersion: number;
  onNotify: (msg: string) => void;
}

/** The year and the custody are the same for the three tabs. */
export function TaxesPage({ tab, portfolioVersion, onNotify }: TaxesPageProps) {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(String(thisYear));
  const [custody, setCustody] = useState<Custody>('nacional');
  const [data, setData] = useState<TaxReportResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    api.getTaxes(Number(year), custody).then(
      (res) => !cancelled && setData(res),
      (err) => !cancelled && setError(err instanceof Error ? err.message : 'Não foi possível calcular os impostos.')
    );
    return () => {
      cancelled = true;
    };
  }, [year, custody, portfolioVersion, revision]);

  return (
    <div className="space-y-(--gap)">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Choice label="Ano" value={year} onChange={setYear} options={Array.from({ length: 5 }, (_, i) => String(thisYear - 4 + i)).map((y) => [y, y] as const)} />
        <div className="flex flex-wrap items-center gap-2 text-note text-muted">
          <span aria-hidden="true">Cripto em corretora</span>
          <Choice
            label="Cripto em corretora"
            value={custody}
            onChange={setCustody}
            options={[
              ['nacional', 'do Brasil'],
              ['exterior', 'do exterior'],
            ]}
          />
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-body text-loss">
          {error}{' '}
          <button type="button" onClick={() => setRevision((r) => r + 1)} className="link cursor-pointer">
            Tentar de novo
          </button>
        </p>
      ) : !data ? (
        <p className="py-12 text-body text-muted">Calculando os impostos...</p>
      ) : (
        <div key={tab} className="arrive space-y-(--gap)">
          {data.warnings.length > 0 && tab !== 'tax_return' && (
            <p className="border-l-2 border-warn pl-3 text-body text-ink">
              <strong className="font-semibold text-warn">
                {data.warnings.length} {data.warnings.length === 1 ? 'ponto' : 'pontos'} para conferir
              </strong>{' '}
              nos seus lançamentos, porque isso pode mudar o imposto.{' '}
              <a href={pageHref('tax_return')} className="link">
                Ver em Declaração
              </a>
            </p>
          )}
          {tab === 'taxes' && <TaxPay data={data} onNotify={onNotify} onChanged={() => setRevision((r) => r + 1)} />}
          {tab === 'tax_results' && <TaxResults data={data} />}
          {tab === 'tax_return' && <TaxReturn data={data} onNotify={onNotify} />}
          <p className="max-w-prose text-note text-muted">{data.disclaimer}</p>
        </div>
      )}
    </div>
  );
}
