# Task 2: i18n strings across all 7 locales

**Status**: ✅ Complete

**Files modified**:
- `src/i18n/en.ts`
- `src/i18n/ar.ts`
- `src/i18n/de.ts`
- `src/i18n/es.ts`
- `src/i18n/fr.ts`
- `src/i18n/ru.ts`
- `src/i18n/zh.ts`

**Keys added** (4 per locale × 7 locales = 28 entries):
- `queue.position`: "Your message has been queued. Position: {position}."
- `queue.drained`: "Processing queued prompt. Remaining: {remaining}."
- `queue.full`: "Queue is full ({maxSize} max). Please wait or use /abort."
- `queue.drain_failed`: "Failed to process queued prompt. Remaining: {remaining}."

**Note**: These keys are typed through the existing `I18nKey` union type in `en.ts` — no separate types file needed.
