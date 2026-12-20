import { isValidCalendarDate } from "@playos/validators";

export interface PricingRuleRecord {
  id?: string;
  courtId?: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  pricePaise: number;
}

/**
 * Normalizes `HH:mm` or PostgreSQL TIME `HH:mm:ss` to integer minutes since 00:00.
 */
export function parseTimeToMinutes(value: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(value.trim());
  if (!match) {
    throw new Error(`Invalid 24-hour time string: "${value}"`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours * 60 + minutes;
}

/**
 * Formats integer minutes since midnight into `HH:mm` 24-hour time.
 */
export function formatMinutesToTime(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60)
    .toString()
    .padStart(2, "0");
  const minutes = (totalMinutes % 60).toString().padStart(2, "0");
  return `${hours}:${minutes}`;
}

/**
 * Normalizes `HH:mm:ss` from PostgreSQL TIME to `HH:mm`.
 */
export function normalizeSlotTime(value: string): string {
  return formatMinutesToTime(parseTimeToMinutes(value));
}

/**
 * Checks whether two half-open intervals `[aStart, aEnd)` and `[bStart, bEnd)` overlap.
 * Adjacent intervals (e.g. `[06:00, 18:00)` and `[18:00, 23:00)`) do NOT overlap.
 */
export function doTimeWindowsOverlap(
  aStartTime: string,
  aEndTime: string,
  bStartTime: string,
  bEndTime: string,
): boolean {
  const aStart = parseTimeToMinutes(aStartTime);
  const aEnd = parseTimeToMinutes(aEndTime);
  const bStart = parseTimeToMinutes(bStartTime);
  const bEnd = parseTimeToMinutes(bEndTime);
  return aStart < bEnd && bStart < aEnd;
}

/**
 * Returns IST day of week (`0 = Sunday .. 6 = Saturday`) for a validated `YYYY-MM-DD` string.
 */
export function getIstDayOfWeek(slotDateIST: string): number {
  if (!isValidCalendarDate(slotDateIST)) {
    throw new Error(`Invalid IST date string: "${slotDateIST}"`);
  }
  const [yearStr, monthStr, dayStr] = slotDateIST.split("-");
  const utcMidnight = new Date(
    Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr)),
  );
  return utcMidnight.getUTCDay();
}

/**
 * Pure IST dynamic price resolver reading exclusively from DB `pricing_rules`.
 * Returns exact integer paise for a 1-hour slot starting at `startTime`, or `null`
 * if no configured rule covers that day/time window.
 */
export function resolveSlotPricePaise(
  rules: readonly PricingRuleRecord[],
  slotDateIST: string,
  startTime: string,
): number | null {
  const dayOfWeek = getIstDayOfWeek(slotDateIST);
  const slotMinutes = parseTimeToMinutes(startTime);

  for (const rule of rules) {
    if (rule.dayOfWeek !== dayOfWeek) {
      continue;
    }
    const ruleStart = parseTimeToMinutes(rule.startTime);
    const ruleEnd = parseTimeToMinutes(rule.endTime);

    if (slotMinutes >= ruleStart && slotMinutes < ruleEnd) {
      return rule.pricePaise;
    }
  }

  return null;
}
