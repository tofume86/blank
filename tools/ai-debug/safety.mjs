/* Safety rails for automated checks on real devices.
   Destructive controls are never clicked by fuzz unless the user explicitly
   passes --allow-destructive. --avoid adds patterns to the default list. */
export const DEFAULT_AVOID = /(удал|очист|сброс|заверш|сдать|отправ|подтверд|выйти|выход|logout|delete|remove|clear|reset|finish|submit|confirm|buy|pay|checkout|оплат|купить|заказ|sign\s*out|unsubscribe|отписаться|подписаться)/i;

export function buildAvoidRegex(flags = {}) {
  const extra = flags.avoid ? new RegExp(String(flags.avoid), 'i') : null;
  if (flags['allow-destructive']) return extra;
  return extra ? new RegExp(DEFAULT_AVOID.source + '|' + extra.source, 'i') : DEFAULT_AVOID;
}

export function isDestructiveText(text, re = DEFAULT_AVOID) {
  return !!(re && re.test(String(text || '')));
}
