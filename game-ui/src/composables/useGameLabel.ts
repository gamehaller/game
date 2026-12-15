import { useI18n } from 'vue-i18n';

/** 玩法标签可能是数字或翻译键；数字、旧版数字字符串和占位符直接展示。 */
export function formatGameLabel(label: string | number, translate: (key: string) => string): string {
  if (typeof label === 'number' || /^[+-]?\d+(?:\.\d+)?$/.test(label.trim()) || label === '—' || label === '') return String(label);
  return translate(label);
}

export function useGameLabel() {
  const { t } = useI18n();
  return { t, gameLabel: (label: string | number) => formatGameLabel(label, t) };
}
