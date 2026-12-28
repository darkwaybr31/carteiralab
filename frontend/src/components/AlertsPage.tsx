import { useEffect, useState } from 'react';
import { api } from '../api/client';
import type { AlertRuleEvaluated, AlertRuleType, HoldingPosition } from '../types';
import { formatDecimal, formatNative } from '../utils/format';
import { maskText } from '../utils/privacy';
import { TickerLink } from './TickerLink';
import { RowMenu, Section } from './Ui';

interface AlertsPageProps {
  /** Fills the form when the page of an asset sent the user here. */
  ticker: string | null;
  portfolioVersion: number;
  holdings: HoldingPosition[];
  onCountChange: (triggered: number) => void;
  onNotify: (msg: string) => void;
}

const WHEN: Record<AlertRuleType, { text: string; short: string; start: string; unit: (currency: string) => string }> = {
  price_below: { text: 'o preço cair até', short: 'preço até', start: '', unit: (c) => (c === 'BRL' ? 'R$' : c) },
  price_above: { text: 'o preço subir até', short: 'preço a partir de', start: '', unit: (c) => (c === 'BRL' ? 'R$' : c) },
  mos_above: { text: 'a margem até o meu preço-teto for de', short: 'margem a partir de', start: '15', unit: () => '%' },
  weight_above: { text: 'o peso na carteira passar de', short: 'peso acima de', start: '15', unit: () => '%' },
  tax_acoes_near_limit: { text: 'as vendas de ações no mês chegarem a', short: 'Vendas de ações no mês a partir de', start: '18000', unit: () => 'R$' },
};

export function AlertsPage({ ticker, portfolioVersion, holdings, onCountChange, onNotify }: AlertsPageProps) {
  const [alerts, setAlerts] = useState<AlertRuleEvaluated[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [type, setType] = useState<AlertRuleType>('price_below');
  const [asset, setAsset] = useState(ticker ?? holdings[0]?.ticker ?? '');
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (ticker) setAsset(ticker);
  }, [ticker]);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    api.getAlerts().then(
      (rows) => !cancelled && setAlerts(rows),
      () => !cancelled && setFailed(true)
    );
    return () => {
      cancelled = true;
    };
  }, [portfolioVersion]);

  const fired = alerts?.filter((a) => a.triggered && a.is_active) ?? [];
  const count = alerts ? alerts.filter((a) => a.triggered).length : null;
  useEffect(() => {
    if (count !== null) onCountChange(count);
  }, [count, onCountChange]);

  const run = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Não foi possível alterar o alerta.');
    }
  };

  const holding = holdings.find((h) => h.ticker === asset);
  const currency = holding?.currency ?? 'BRL';
  const priced = type === 'price_below' || type === 'price_above';
  const tickers = [...new Set([...(ticker ? [ticker] : []), ...holdings.filter((h) => !h.is_closed).map((h) => h.ticker)])];
  const unit = WHEN[type].unit(currency);

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    const threshold = Number(value);
    if (!(threshold >= 0) || value.trim() === '') return;
    const whole = type === 'tax_acoes_near_limit' || asset === '';
    const written = unit === '%' ? `${formatDecimal(threshold, 1)}%` : formatNative(threshold, priced ? currency : 'BRL');
    setSaving(true);
    void run(async () => {
      const created = await api.createAlert({
        ticker: whole ? null : asset,
        rule_type: type,
        threshold,
        label: `${type === 'tax_acoes_near_limit' ? '' : `${asset || 'Qualquer ativo'}: `}${WHEN[type].short} ${written}`,
      });
      setAlerts((cur) => [created, ...(cur ?? [])]);
      setValue('');
      onNotify('Alerta criado.');
    }).finally(() => setSaving(false));
  };

  const menu = (a: AlertRuleEvaluated) => (
    <RowMenu
      label={`Mais ações para o alerta ${a.label}`}
      actions={[
        {
          label: a.is_active ? 'Pausar' : 'Ativar',
          run: () =>
            void run(async () => {
              const updated = await api.toggleAlert(a.id);
              setAlerts((cur) => cur && cur.map((x) => (x.id === a.id ? updated : x)));
            }),
        },
        {
          label: 'Excluir',
          danger: true,
          run: () =>
            void run(async () => {
              await api.deleteAlert(a.id);
              setAlerts((cur) => cur && cur.filter((x) => x.id !== a.id));
              onNotify('Alerta excluído.');
            }),
        },
      ]}
    />
  );
  const waiting = alerts?.filter((a) => !fired.includes(a)) ?? [];

  return (
    <>
      <form onSubmit={create} className="flex flex-wrap items-center gap-x-2 gap-y-3 rounded-block bg-hero p-5 text-body text-ink lg:p-6">
        <span>Avise quando</span>
        <select
          aria-label="O que acontece"
          value={type}
          onChange={(e) => {
            const next = e.target.value as AlertRuleType;
            setType(next);
            setValue(WHEN[next].start);
            if (next !== 'weight_above' && asset === '') setAsset(tickers[0] ?? '');
          }}
          className="field w-auto! max-w-full font-semibold"
        >
          {(Object.keys(WHEN) as AlertRuleType[]).map((k) => (
            <option key={k} value={k}>
              {WHEN[k].text}
            </option>
          ))}
        </select>
        <span className="flex items-center gap-1.5">
          {unit !== '%' && <span className="text-muted">{unit}</span>}
          <input
            type="number"
            required
            min={0}
            step="any"
            aria-label={`Valor em ${unit}`}
            placeholder={priced && holding ? holding.current_price_native.toFixed(2) : ''}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className="field w-28! font-semibold tabular-nums"
          />
          {unit === '%' && <span className="text-muted">%</span>}
        </span>
        {type !== 'tax_acoes_near_limit' && (
          <>
            <span>em</span>
            <select aria-label="Ativo" value={asset} onChange={(e) => setAsset(e.target.value)} className="field w-auto! font-semibold">
              {type === 'weight_above' && <option value="">qualquer ativo</option>}
              {tickers.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </>
        )}
        <button type="submit" disabled={saving || (tickers.length === 0 && type !== 'tax_acoes_near_limit')} className="btn btn-primary">
          Criar alerta
        </button>
        {priced && holding && <span className="w-full text-note text-muted tabular-nums">Hoje: {formatNative(holding.current_price_native, currency)}. O app confere quando as cotações são atualizadas.</span>}
      </form>

      {failed && <p role="alert" className="text-body text-loss">Não foi possível carregar os alertas.</p>}
      {!alerts && !failed && <p className="text-body text-muted">Carregando...</p>}

      {fired.length > 0 && (
        <Section title={fired.length === 1 ? '1 alerta disparado' : `${fired.length} alertas disparados`}>
          <ul className="grid gap-3 md:grid-cols-2">
            {fired.map((a) => (
              <li key={a.id} className="flex items-start justify-between gap-3 rounded-block bg-warn-soft p-4 text-body">
                <div>
                  <p className="font-semibold text-ink">{a.label}</p>
                  <p className="text-ink">{maskText(a.message)}</p>
                  {a.ticker && (
                    <p className="mt-2">
                      <TickerLink ticker={a.ticker} className="link" />
                    </p>
                  )}
                </div>
                {menu(a)}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {alerts && (
        <Section title="Esperando">
          {waiting.length === 0 ? (
            <p className="text-body text-muted">{alerts.length === 0 ? 'Nenhum alerta. Crie o primeiro acima.' : 'Nenhum outro alerta.'}</p>
          ) : (
            <ul>
              {waiting.map((a) => (
                <li key={a.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-line py-(--row) text-body">
                  <div>
                    <p className={`font-medium ${a.is_active ? 'text-ink' : 'text-muted'}`}>
                      {a.label}
                      {!a.is_active && ' (pausado)'}
                    </p>
                    <p className="text-note text-muted tabular-nums">Agora: {maskText(a.current_value_label)}</p>
                  </div>
                  {menu(a)}
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
    </>
  );
}
