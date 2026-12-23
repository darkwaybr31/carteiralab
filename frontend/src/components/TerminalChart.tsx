import { useEffect, useRef, useState } from 'react';
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type LogicalRange,
  type SeriesMarker,
  type Time,
} from 'lightweight-charts';
import type {
  CompareResponse,
  OpenBBHistoryPoint,
  TerminalPortfolioOverlay,
  TerminalTechnicalPoint,
} from '../types';
import { formatNative } from '../utils/format';

export type ChartStyleType = 'candles' | 'area' | 'line';
export type SubPaneType = 'none' | 'rsi' | 'macd';

export interface ChartOverlaysConfig {
  volume: boolean;
  sma20: boolean;
  sma50: boolean;
  ema200: boolean;
  bollinger: boolean;
  vwap: boolean;
  grahamLine: boolean;
  portfolioLines: boolean;
  tradeMarkers: boolean;
}

interface TerminalChartProps {
  symbol: string;
  currency: string;
  history: OpenBBHistoryPoint[];
  technicals: TerminalTechnicalPoint[];
  portfolioOverlay: TerminalPortfolioOverlay;
  grahamFairPrice: number | null;
  chartStyle: ChartStyleType;
  subPane: SubPaneType;
  overlays: ChartOverlaysConfig;
  compareData: CompareResponse | null;
  terminalDark: boolean;
}

interface HoverLegend {
  date: string;
  open?: number;
  high?: number;
  low?: number;
  close?: number;
  volume?: number;
  sma20?: number | null;
  sma50?: number | null;
  rsi14?: number | null;
}

interface CompareHoverLegend {
  date: string;
  values: Array<{ symbol: string; label: string; color: string; returnPct: number | null }>;
}

export function TerminalChart({
  symbol,
  currency,
  history,
  technicals,
  portfolioOverlay,
  grahamFairPrice,
  chartStyle,
  subPane,
  overlays,
  compareData,
  terminalDark,
}: TerminalChartProps) {
  const mainContainerRef = useRef<HTMLDivElement | null>(null);
  const subContainerRef = useRef<HTMLDivElement | null>(null);
  const [legend, setLegend] = useState<HoverLegend | null>(null);
  const [compLegend, setCompLegend] = useState<CompareHoverLegend | null>(null);

  // Preserve zoom/scroll across overlay toggles on the same dataset
  const savedRangeRef = useRef<{ key: string; range: LogicalRange | null }>({
    key: '',
    range: null,
  });

  const isCompareMode = Boolean(compareData && compareData.series.length > 0);

  useEffect(() => {
    const container = mainContainerRef.current;
    if (!container) return;

    const bg = terminalDark ? '#070b14' : '#ffffff';
    const textColor = terminalDark ? '#94a3b8' : '#475569';
    const gridColor = terminalDark ? '#141e30' : '#f1f5f9';
    const borderColor = terminalDark ? '#1e293b' : '#e2e8f0';

    const chart: IChartApi = createChart(container, {
      width: container.clientWidth,
      height: isCompareMode ? 420 : subPane === 'none' ? 430 : 340,
      layout: {
        background: { type: ColorType.Solid, color: bg },
        textColor,
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: '#f59e0b', width: 1, style: LineStyle.Dashed },
        horzLine: { color: '#f59e0b', width: 1, style: LineStyle.Dashed },
      },
      rightPriceScale: {
        borderColor,
      },
      timeScale: {
        borderColor,
        timeVisible: false,
      },
    });

    // Deduplicate and sort history points strictly ascending by date
    const byDate = new Map<string, OpenBBHistoryPoint>();
    for (const p of history) {
      if (p.date && Number.isFinite(p.close)) {
        byDate.set(p.date, p);
      }
    }
    const cleanHist = Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
    const techMap = new Map(technicals.map((t) => [t.date, t]));

    const datasetKey = isCompareMode
      ? `COMP:${compareData?.series.map((s) => `${s.symbol}:${s.points.length}`).join('|')}`
      : `GP:${symbol}:${cleanHist.length}:${cleanHist[0]?.date ?? ''}:${cleanHist[cleanHist.length - 1]?.date ?? ''}`;

    if (isCompareMode && compareData) {
      // Normalized % comparison mode (COMP) aligned on common baseline date
      const seriesByDate = compareData.series.map((s) => {
        const map = new Map<string, number>();
        for (const pt of s.points) {
          map.set(pt.date, pt.return_pct);
        }
        return { series: s, map };
      });

      compareData.series.forEach((s) => {
        const line = chart.addSeries(LineSeries, {
          color: s.color,
          lineWidth: 2,
          title: s.label,
          priceFormat: {
            type: 'custom',
            formatter: (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`,
          },
        });
        const uniquePts = new Map<string, number>();
        for (const pt of s.points) {
          uniquePts.set(pt.date, pt.return_pct);
        }
        line.setData(
          Array.from(uniquePts.entries())
            .sort((a, b) => a[0].localeCompare(b[0]))
            .map(([d, v]) => ({ time: d as Time, value: v }))
        );
      });

      const lastCompDate =
        compareData.series[0]?.points[compareData.series[0].points.length - 1]?.date ?? '';
      const buildCompLegend = (dStr: string): CompareHoverLegend => ({
        date: dStr,
        values: seriesByDate.map(({ series, map }) => ({
          symbol: series.symbol,
          label: series.label,
          color: series.color,
          returnPct: map.has(dStr) ? (map.get(dStr) ?? null) : series.total_return_pct,
        })),
      });

      setLegend(null);
      setCompLegend(lastCompDate ? buildCompLegend(lastCompDate) : null);

      chart.subscribeCrosshairMove((param) => {
        if (!param.time) {
          setCompLegend(lastCompDate ? buildCompLegend(lastCompDate) : null);
          return;
        }
        setCompLegend(buildCompLegend(String(param.time)));
      });
    } else if (cleanHist.length > 0) {
      setCompLegend(null);
      // Price Mode (GP)
      let mainSeries;
      if (chartStyle === 'candles') {
        mainSeries = chart.addSeries(CandlestickSeries, {
          upColor: '#22c55e',
          downColor: '#ef4444',
          borderUpColor: '#22c55e',
          borderDownColor: '#ef4444',
          wickUpColor: '#22c55e',
          wickDownColor: '#ef4444',
        });
        mainSeries.setData(
          cleanHist.map((p) => ({
            time: p.date as Time,
            open: p.open ?? p.close,
            high: p.high ?? p.close,
            low: p.low ?? p.close,
            close: p.close,
          }))
        );
      } else if (chartStyle === 'area') {
        mainSeries = chart.addSeries(AreaSeries, {
          lineColor: '#f59e0b',
          topColor: 'rgba(245, 158, 11, 0.28)',
          bottomColor: 'rgba(245, 158, 11, 0.01)',
          lineWidth: 2,
        });
        mainSeries.setData(cleanHist.map((p) => ({ time: p.date as Time, value: p.close })));
      } else {
        mainSeries = chart.addSeries(LineSeries, {
          color: '#f59e0b',
          lineWidth: 2,
        });
        mainSeries.setData(cleanHist.map((p) => ({ time: p.date as Time, value: p.close })));
      }

      // Volume Histogram
      if (overlays.volume) {
        const volSeries = chart.addSeries(HistogramSeries, {
          priceFormat: { type: 'volume' },
          priceScaleId: 'vol',
        });
        chart.priceScale('vol').applyOptions({
          scaleMargins: { top: 0.82, bottom: 0 },
        });
        volSeries.setData(
          cleanHist.map((p) => {
            const isUp = p.close >= (p.open ?? p.close);
            return {
              time: p.date as Time,
              value: p.volume ?? 0,
              color: isUp ? 'rgba(34, 197, 94, 0.30)' : 'rgba(239, 68, 68, 0.30)',
            };
          })
        );
      }

      // Technical Overlays
      const addLineOverlay = (
        key: 'sma20' | 'sma50' | 'ema200' | 'bb_upper' | 'bb_lower' | 'vwap',
        color: string,
        lineStyle = LineStyle.Solid,
        width: 1 | 2 = 1
      ) => {
        const data = cleanHist
          .map((p) => {
            const v = techMap.get(p.date)?.[key];
            return v != null ? { time: p.date as Time, value: v } : null;
          })
          .filter((x): x is { time: Time; value: number } => x !== null);
        if (data.length > 0) {
          const s = chart.addSeries(LineSeries, {
            color,
            lineWidth: width,
            lineStyle,
            priceLineVisible: false,
            lastValueVisible: false,
          });
          s.setData(data);
        }
      };

      if (overlays.sma20) addLineOverlay('sma20', '#38bdf8', LineStyle.Solid, 1);
      if (overlays.sma50) addLineOverlay('sma50', '#f59e0b', LineStyle.Solid, 1);
      if (overlays.ema200) addLineOverlay('ema200', '#a78bfa', LineStyle.Solid, 2);
      if (overlays.vwap) addLineOverlay('vwap', '#ec4899', LineStyle.Solid, 2);
      if (overlays.bollinger) {
        addLineOverlay('bb_upper', 'rgba(129, 140, 248, 0.65)', LineStyle.Dashed, 1);
        addLineOverlay('bb_lower', 'rgba(129, 140, 248, 0.65)', LineStyle.Dashed, 1);
      }

      // Independent Market Valuation Reference Line (decoupled from portfolio overlay!)
      if (overlays.grahamLine && grahamFairPrice) {
        mainSeries.createPriceLine({
          price: grahamFairPrice,
          color: '#38bdf8',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'Ref. Graham',
        });
      }

      // Optional Portfolio Horizontal Price Lines (PM, Preço-Teto pessoal)
      if (overlays.portfolioLines) {
        if (portfolioOverlay.in_portfolio && portfolioOverlay.avg_price_native) {
          mainSeries.createPriceLine({
            price: portfolioOverlay.avg_price_native,
            color: '#10b981',
            lineWidth: 2,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: 'PM Carteira',
          });
        }
        if (portfolioOverlay.in_portfolio && portfolioOverlay.fair_price) {
          mainSeries.createPriceLine({
            price: portfolioOverlay.fair_price,
            color: '#f59e0b',
            lineWidth: 2,
            lineStyle: LineStyle.Dotted,
            axisLabelVisible: true,
            title: 'Preço-Teto',
          });
        }
      }

      // Buy / Sell Trade Markers snapped to valid trading dates (sorted strictly ascending)
      if (overlays.tradeMarkers && portfolioOverlay.markers.length > 0) {
        const candleDates = cleanHist.map((p) => p.date);
        const snapDate = (rawDate: string): string | null => {
          if (rawDate < candleDates[0] || rawDate > candleDates[candleDates.length - 1]) {
            return null;
          }
          for (const d of candleDates) {
            if (d >= rawDate) return d;
          }
          return null;
        };

        const seriesMarkers: SeriesMarker<Time>[] = [];
        for (const m of portfolioOverlay.markers) {
          const snapped = snapDate(m.date);
          if (!snapped) continue;
          seriesMarkers.push({
            time: snapped as Time,
            position: m.tx_type === 'buy' ? 'belowBar' : 'aboveBar',
            color: m.tx_type === 'buy' ? '#22c55e' : '#ef4444',
            shape: m.tx_type === 'buy' ? 'arrowUp' : 'arrowDown',
            text: m.label,
          });
        }
        seriesMarkers.sort((a, b) => String(a.time).localeCompare(String(b.time)));
        if (seriesMarkers.length > 0) {
          createSeriesMarkers(mainSeries, seriesMarkers);
        }
      }

      // Default legend = latest candle
      const last = cleanHist[cleanHist.length - 1];
      const lastTech = techMap.get(last.date);
      const latestLegend: HoverLegend = {
        date: last.date,
        open: last.open ?? last.close,
        high: last.high ?? last.close,
        low: last.low ?? last.close,
        close: last.close,
        volume: last.volume ?? undefined,
        sma20: lastTech?.sma20,
        sma50: lastTech?.sma50,
        rsi14: lastTech?.rsi14,
      };
      setLegend(latestLegend);

      chart.subscribeCrosshairMove((param) => {
        if (!param.time) {
          setLegend(latestLegend);
          return;
        }
        const dStr = String(param.time);
        const pt = byDate.get(dStr);
        if (!pt) {
          setLegend(latestLegend);
          return;
        }
        const t = techMap.get(dStr);
        setLegend({
          date: dStr,
          open: pt.open ?? pt.close,
          high: pt.high ?? pt.close,
          low: pt.low ?? pt.close,
          close: pt.close,
          volume: pt.volume ?? undefined,
          sma20: t?.sma20,
          sma50: t?.sma50,
          rsi14: t?.rsi14,
        });
      });
    } else {
      setLegend(null);
      setCompLegend(null);
    }

    // Optional Sub-Pane (RSI or MACD) — padded with whitespace bars for exact 1:1 date/index alignment!
    let subChart: IChartApi | null = null;
    if (!isCompareMode && subPane !== 'none' && subContainerRef.current && cleanHist.length > 0) {
      const subEl = subContainerRef.current;
      subChart = createChart(subEl, {
        width: subEl.clientWidth,
        height: 120,
        layout: {
          background: { type: ColorType.Solid, color: bg },
          textColor,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
          fontSize: 10,
        },
        grid: {
          vertLines: { color: gridColor },
          horzLines: { color: gridColor },
        },
        rightPriceScale: { borderColor },
        timeScale: { borderColor, visible: true },
      });

      if (subPane === 'rsi') {
        const rsiSeries = subChart.addSeries(LineSeries, {
          color: '#a78bfa',
          lineWidth: 2,
          title: 'RSI(14)',
        });
        // Include whitespace points ({ time }) for warmup bars so logical indices align 1:1 with mainChart
        const rsiData = cleanHist.map((p) => {
          const v = techMap.get(p.date)?.rsi14;
          return v != null ? { time: p.date as Time, value: v } : { time: p.date as Time };
        });
        rsiSeries.setData(rsiData);
        rsiSeries.createPriceLine({
          price: 70,
          color: 'rgba(239, 68, 68, 0.55)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: '70',
        });
        rsiSeries.createPriceLine({
          price: 30,
          color: 'rgba(34, 197, 94, 0.55)',
          lineWidth: 1,
          lineStyle: LineStyle.Dashed,
          axisLabelVisible: true,
          title: '30',
        });
      } else if (subPane === 'macd') {
        const histS = subChart.addSeries(HistogramSeries, { priceLineVisible: false });
        const macdS = subChart.addSeries(LineSeries, { color: '#38bdf8', lineWidth: 2, title: 'MACD' });
        const sigS = subChart.addSeries(LineSeries, { color: '#f59e0b', lineWidth: 1, title: 'Signal' });

        histS.setData(
          cleanHist.map((p) => {
            const v = techMap.get(p.date)?.macd_hist;
            return v != null
              ? {
                  time: p.date as Time,
                  value: v,
                  color: v >= 0 ? 'rgba(34, 197, 94, 0.55)' : 'rgba(239, 68, 68, 0.55)',
                }
              : { time: p.date as Time };
          })
        );
        macdS.setData(
          cleanHist.map((p) => {
            const v = techMap.get(p.date)?.macd;
            return v != null ? { time: p.date as Time, value: v } : { time: p.date as Time };
          })
        );
        sigS.setData(
          cleanHist.map((p) => {
            const v = techMap.get(p.date)?.macd_signal;
            return v != null ? { time: p.date as Time, value: v } : { time: p.date as Time };
          })
        );
      }

      // Bidirectional visible logical range sync with loop guard
      let isSyncing = false;
      chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
        if (range) {
          savedRangeRef.current = { key: datasetKey, range };
        }
        if (isSyncing || !range || !subChart) return;
        isSyncing = true;
        subChart.timeScale().setVisibleLogicalRange(range);
        isSyncing = false;
      });
      subChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
        if (range) {
          savedRangeRef.current = { key: datasetKey, range };
        }
        if (isSyncing || !range) return;
        isSyncing = true;
        chart.timeScale().setVisibleLogicalRange(range);
        isSyncing = false;
      });
    } else {
      chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
        if (range) {
          savedRangeRef.current = { key: datasetKey, range };
        }
      });
    }

    // Restore previous zoom/scroll if same dataset, otherwise fitContent cleanly
    if (savedRangeRef.current.key === datasetKey && savedRangeRef.current.range) {
      chart.timeScale().setVisibleLogicalRange(savedRangeRef.current.range);
      if (subChart) {
        subChart.timeScale().setVisibleLogicalRange(savedRangeRef.current.range);
      }
    } else {
      chart.timeScale().fitContent();
      if (subChart) {
        subChart.timeScale().fitContent();
      }
    }

    const observer = new ResizeObserver(() => {
      if (mainContainerRef.current) {
        chart.applyOptions({ width: mainContainerRef.current.clientWidth });
      }
      if (subChart && subContainerRef.current) {
        subChart.applyOptions({ width: subContainerRef.current.clientWidth });
      }
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
      chart.remove();
      if (subChart) subChart.remove();
    };
  }, [
    symbol,
    currency,
    history,
    technicals,
    portfolioOverlay,
    grahamFairPrice,
    chartStyle,
    subPane,
    overlays,
    compareData,
    isCompareMode,
    terminalDark,
  ]);

  return (
    <div className="relative">
      {/* Dynamic OHLCV Legend Bar */}
      {!isCompareMode && legend && (
        <div
          className={`flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 py-1.5 font-mono text-[11px] tabular-nums ${
            terminalDark
              ? 'border-[#1a2335] bg-[#0b101b] text-slate-300'
              : 'border-slate-200 bg-slate-50 text-slate-700'
          }`}
        >
          <span className="font-bold text-amber-500">{symbol}</span>
          <span className="text-slate-400">{legend.date}</span>
          <span>
            O <strong className={terminalDark ? 'text-white' : 'text-slate-900'}>{formatNative(legend.open ?? 0, currency)}</strong>
          </span>
          <span>
            H <strong className="text-emerald-500">{formatNative(legend.high ?? 0, currency)}</strong>
          </span>
          <span>
            L <strong className="text-rose-500">{formatNative(legend.low ?? 0, currency)}</strong>
          </span>
          <span>
            C <strong className={terminalDark ? 'text-white' : 'text-slate-900'}>{formatNative(legend.close ?? 0, currency)}</strong>
          </span>
          {overlays.sma20 && legend.sma20 != null && (
            <span className="text-sky-400">SMA20 {legend.sma20.toFixed(2)}</span>
          )}
          {overlays.sma50 && legend.sma50 != null && (
            <span className="text-amber-400">SMA50 {legend.sma50.toFixed(2)}</span>
          )}
          {legend.rsi14 != null && (
            <span className="text-violet-400">RSI14 {legend.rsi14.toFixed(1)}</span>
          )}
        </div>
      )}

      {/* Compare Legend Strip (dynamic on hover!) */}
      {isCompareMode && compareData && (
        <div
          className={`flex flex-wrap items-center gap-4 border-b px-3 py-1.5 font-mono text-[11px] tabular-nums ${
            terminalDark
              ? 'border-[#1a2335] bg-[#0b101b] text-slate-200'
              : 'border-slate-200 bg-slate-50 text-slate-700'
          }`}
        >
          <span className="font-bold text-amber-500">
            COMP // RETORNO NORMALIZADO (%){compLegend?.date ? ` · ${compLegend.date}` : ''}
          </span>
          {(compLegend?.values ??
            compareData.series.map((s) => ({
              symbol: s.symbol,
              label: s.label,
              color: s.color,
              returnPct: s.total_return_pct,
            }))).map((s) => (
            <span key={s.symbol} className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: s.color }} />
              <strong>{s.label}</strong>
              {s.returnPct != null && (
                <span className={s.returnPct >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                  {s.returnPct >= 0 ? '+' : ''}
                  {s.returnPct.toFixed(2)}%
                </span>
              )}
            </span>
          ))}
        </div>
      )}

      {/* Main Canvas */}
      <div ref={mainContainerRef} className="w-full" />

      {/* Sub-Pane Canvas (RSI / MACD) */}
      {!isCompareMode && subPane !== 'none' && (
        <div
          className={`border-t ${terminalDark ? 'border-[#1a2335]' : 'border-slate-200'}`}
        >
          <div
            className={`px-3 py-1 font-mono text-[10px] font-bold uppercase tracking-wider ${
              terminalDark ? 'bg-[#0b101b] text-amber-400' : 'bg-slate-50 text-slate-600'
            }`}
          >
            {subPane === 'rsi' ? 'RSI (14) — Sobrecompra 70 / Sobrevenda 30' : 'MACD (12, 26, 9)'}
          </div>
          <div ref={subContainerRef} className="w-full" />
        </div>
      )}
    </div>
  );
}
