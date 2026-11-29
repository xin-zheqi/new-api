import { createInstance } from 'i18next'
import { initReactI18next } from 'react-i18next'

// The standalone build includes only keys used by this panel, from the shared locales.
declare const PANEL_TRANSLATIONS: Record<
  string,
  { translation: Record<string, string> }
>

export const panelI18n = createInstance()

export async function initializeLanguage(): Promise<void> {
  let language = navigator.language
  if (language.startsWith('zh')) {
    language = /TW|HK|Hant/i.test(language) ? 'zh-TW' : 'zh'
  } else {
    language = language.split('-')[0]
  }
  const locale = language in PANEL_TRANSLATIONS ? language : 'zh'
  await panelI18n.use(initReactI18next).init({
    lng: locale,
    fallbackLng: false,
    keySeparator: false,
    nsSeparator: false,
    interpolation: { escapeValue: false },
    resources: PANEL_TRANSLATIONS,
  })
  document.documentElement.lang = locale
  document.title = `New API · ${panelI18n.t('Backup operations')}`
}
