import { createI18n } from 'vue-i18n';
import enUs from './en-us.json';
import zhCn from './zh-cn.json';
import zhTw from './zh-tw.json';

const supportedLocales = ['zh-cn', 'zh-tw', 'en-us'] as const;
type SupportedLocale = (typeof supportedLocales)[number];
const savedLocale = typeof window !== 'undefined' ? window.localStorage.getItem('niuniu-locale') : null;

/** 三语资源实例：默认简体中文，文案 key 统一使用中文原文。 */
export const i18n = createI18n({
  legacy: false,
  locale: savedLocale && supportedLocales.includes(savedLocale as SupportedLocale) ? savedLocale : 'zh-cn',
  fallbackLocale: 'en-us',
  messages: { 'zh-cn': zhCn, 'zh-tw': zhTw, 'en-us': enUs },
});
