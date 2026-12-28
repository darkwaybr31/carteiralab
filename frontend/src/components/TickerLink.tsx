import { assetHref } from '../utils/navigation';

/** Every ticker of the app leads to the page of the asset. */
export function TickerLink({ ticker, className = 'font-bold text-slate-900' }: { ticker: string; className?: string }) {
  return (
    <a
      href={assetHref(ticker)}
      onClick={(e) => e.stopPropagation()} // rows may have a click of their own
      title={`Abrir a página de ${ticker}`}
      className={`${className} underline-offset-2 hover:underline`}
    >
      {ticker}
    </a>
  );
}
