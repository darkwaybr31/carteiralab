/** Privacy mode: hides the user's amounts and quantities, not market prices or percentages. */

const KEY = 'carteiralab-hide-values';
const MASK = '••••';

function readSaved(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

let hidden = readSaved();

export const valuesHidden = () => hidden;

export function setValuesHidden(next: boolean): void {
  hidden = next;
  try {
    window.localStorage.setItem(KEY, next ? '1' : '0');
  } catch {
    // Without storage the choice lasts until the page is closed
  }
}

/** For an amount already written as text. */
export const maskAmount = (text: string) => (hidden ? MASK : text);
export const maskBRL = (text: string) => (hidden ? `R$ ${MASK}` : text);

/** For sentences written by the backend, which may carry amounts. */
export const maskText = (text: string) => (hidden ? text.replace(/(R\$|US\$|\$)\s?-?\d[\d.,]*/g, `$1 ${MASK}`) : text);
