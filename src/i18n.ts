import en from './locales/en.json';
import tr from './locales/tr.json';
import { settings } from './settings';

type Dict = Record<string, string>;

const dicts: Record<string, Dict> = { en, tr };

/** Looks up a string in the active language, falling back to English. */
export function t(key: string, vars?: Record<string, string | number>): string {
  let text = dicts[settings.lang]?.[key] ?? dicts.en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, String(v));
  return text;
}
