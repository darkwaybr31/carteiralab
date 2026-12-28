import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { contrast, hexToOklch, oklchToHex } from '../src/utils/color.ts';
import { DEFAULT_APPEARANCE, THEMES, buildTheme, cleanAppearance, themeCss, type MenuStyle } from '../src/utils/theme.ts';

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8');
const tokens = (selector: string): Record<string, string> => {
  const at = css.indexOf(`${selector} {`);
  assert.ok(at >= 0, selector);
  return Object.fromEntries([...css.slice(at, css.indexOf('}', at)).matchAll(/--([a-z0-9-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
};
const LIGHT = tokens('[data-theme="grafite"]');
const DARK = tokens('.dark [data-theme="grafite"]');

/** Every pair of ink and ground used by the screens. */
function check(name: string, colors: Record<string, string>, statusToo = true) {
  const pair = (ink: string, ground: string, least = 4.5) => {
    const value = contrast(colors[ink], colors[ground]);
    assert.ok(value >= least, `${name}: ${ink} on ${ground} = ${value.toFixed(2)}`);
  };
  for (const ground of ['ground', 'panel', 'hero']) for (const ink of ['ink', 'muted', 'accent', ...(statusToo ? ['gain', 'loss', 'warn'] : [])]) pair(ink, ground);
  pair('ink', 'accent-soft');
  pair('accent', 'accent-soft');
  pair('on-action', 'action');
  pair('on-action', 'action-strong');
  pair('on-nav', 'nav');
  pair('nav-muted', 'nav');
  pair('on-nav-active', 'nav-active');
  pair('accent', 'line', 3); // bar over its track
}

test('Every theme is complete and reads well, in both modes', () => {
  for (const { key } of THEMES) {
    const [light, dark] = [tokens(`[data-theme="${key}"]`), tokens(`.dark [data-theme="${key}"]`)];
    for (const name of Object.keys(buildTheme('#336699', 'escuro', false))) assert.ok(light[name] && dark[name], `${key}: ${name}`);
    check(`${key}, light`, { ...LIGHT, ...light });
    check(`${key}, dark`, { ...DARK, ...dark });
  }
});

test('A theme made from any colour reads well', () => {
  const colors = ['#000000', '#ffffff', '#808080', '#ffff00', '#0000ff', '#ff0000', '#00ff00', '#767676', '#777777'];
  for (let h = 0; h < 360; h += 24) for (const l of [0.35, 0.55, 0.62, 0.7, 0.85]) colors.push(oklchToHex({ l, c: 0.17, h }));
  for (const color of colors) {
    for (const menu of ['vivo', 'escuro', 'claro'] as MenuStyle[]) {
      for (const dark of [false, true]) check(`${color}, ${menu}, ${dark ? 'dark' : 'light'}`, { ...(dark ? DARK : LIGHT), ...buildTheme(color, menu, dark) }, false);
    }
  }
});

test('Colours survive the trip through OKLCH', () => {
  for (const hex of ['#1f5fbf', '#ffd21f', '#000000', '#ffffff', '#7a2f63']) assert.equal(oklchToHex(hexToOklch(hex)), hex);
});

test('A damaged or old choice goes back to the default, piece by piece', () => {
  assert.deepEqual(cleanAppearance(null), DEFAULT_APPEARANCE);
  const mixed = cleanAppearance({ theme: 'azul', mode: 'x', corners: 'retos', color: 'red;}body{display:none', density: 3 });
  assert.deepEqual(mixed, { ...DEFAULT_APPEARANCE, theme: 'azul', corners: 'retos' });
});

test('The style of the own theme is accepted by the check of index.html', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const source = /if \(css && \/(.+)\/\.test\(css\)\)/.exec(html)?.[1];
  assert.ok(source);
  assert.match(themeCss('#c2410c', 'vivo'), new RegExp(source));
  assert.doesNotMatch('</style><script>alert(1)</script>', new RegExp(source));
});
