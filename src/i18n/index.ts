import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import common from "./locales/zh-Hans/common.json";
import editor from "./locales/zh-Hans/editor.json";
import library from "./locales/zh-Hans/library.json";
import preview from "./locales/zh-Hans/preview.json";
import settings from "./locales/zh-Hans/settings.json";
import enCommon from "./locales/en/common.json";
import enEditor from "./locales/en/editor.json";
import enLibrary from "./locales/en/library.json";
import enPreview from "./locales/en/preview.json";
import enSettings from "./locales/en/settings.json";
export const i18n = createInstance();
i18n.use(initReactI18next);
void i18n.init({
  lng: "zh-Hans",
  fallbackLng: "en",
  defaultNS: "common",
  initAsync: false,
  enableSelector: "strict",
  ns: ["common", "editor", "library", "preview", "settings"],
  resources: {
    "zh-Hans": { common, editor, library, preview, settings },
    en: {
      common: enCommon,
      editor: enEditor,
      library: enLibrary,
      preview: enPreview,
      settings: enSettings,
    },
  },
  interpolation: { escapeValue: false },
  returnNull: false,
});
export const currentLocale = () => i18n.language;
