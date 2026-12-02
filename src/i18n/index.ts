import en from './en.json';
import te from './te.json';

export type AppLanguage = 'en' | 'te';

const DICTS = { en, te };

export function getTranslations(lang: AppLanguage = 'en') {
  return DICTS[lang] || en;
}
