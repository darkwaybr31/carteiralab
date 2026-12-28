import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** Screens already on the visual base of index.css. Add each one as it moves; none may go back. */
const MOVED = ['Ui', 'AppNavigation', 'HomePage', 'PositionsPage', 'FixedIncomePage', 'BrokersPage', 'CorporateEventsNotice', 'GoalProgress', 'Layout', 'AllocationBlocks', 'PortfolioMap', 'Sparkline', 'EvolutionChart', 'HomeHero', 'MonthAgenda', 'AppearancePage', 'PerformancePage', 'ReturnChart', 'TaxesPage', 'TaxPay', 'TaxResults', 'TaxReturn', 'MiniBars', 'IndicatorBar', 'AssetPage', 'AssetIndicators', 'AssetValue', 'AssetThesis', 'AssetPriceChart', 'ThesesPage', 'TransactionsTable', 'MarketBits', 'Dialog', 'TransactionsPage', 'RebalancePage', 'DividendsPage', 'IncomeChart', 'RiskPage', 'RiskCrises', 'RiskMix', 'DrawdownChart', 'FrontierChart', 'GoalsPage', 'SimulatorPage', 'FanChart', 'PolicyPage', 'AlertsPage', 'JournalPage', 'MarketPage', 'ExplorePage', 'NewsPage', 'AnnouncementsPage', 'SettingsPage', 'CatalogStatusRow', 'CvmSyncButton'];

const RULES: Array<[RegExp, string]> = [
  [/text-\[\d/, 'text size out of the scale (use text-note, body, lead, head or figure)'],
  [/\btext-(xs|sm|base|lg|xl|\dxl)\b/, 'old text size'],
  [/\b(?:bg|text|border|divide|ring|fill|stroke)-(?:slate|gray|zinc|neutral|stone|red|rose|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink)-\d/, 'colour without a meaning (use ink, muted, accent, gain, loss or warn)'],
  [/\brounded-(?:xl|2xl|3xl|full)\b/, 'round box'],
  [/\buppercase\b/, 'capital letters'],
  [/bg-gradient|shadow-(?:xs|sm|lg|xl|2xl)|backdrop-blur/, 'decoration'],
  [/#[0-9a-fA-F]{6}\b/, 'colour outside index.css'],
];

test('Moved screens only use the visual base', () => {
  for (const name of MOVED) {
    const source = readFileSync(new URL(`../src/components/${name}.tsx`, import.meta.url), 'utf8');
    for (const [rule, why] of RULES) assert.doesNotMatch(source, rule, `${name}: ${why}`);
  }
});
