/**
 * Formats an integer whole-rupee value using Indian numbering system grouping
 * (last 3 digits, then groups of 2 digits: e.g. 1200 -> "1,200", 125000 -> "1,25,000").
 */
function formatIndianIntegerString(wholeRupees: number): string {
  const digits = String(wholeRupees);
  if (digits.length <= 3) {
    return digits;
  }

  const lastThree = digits.slice(-3);
  const leading = digits.slice(0, -3);
  const groupedLeading = leading.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${groupedLeading},${lastThree}`;
}

/**
 * Formats integer paise (`100 paise = ₹1.00`) to INR string using pure integer
 * division and modulo arithmetic (zero floating-point currency math).
 *
 * Examples:
 * - `formatInrFromPaise(0)` -> `'₹0.00'`
 * - `formatInrFromPaise(50)` -> `'₹0.50'`
 * - `formatInrFromPaise(45000)` -> `'₹450.00'`
 * - `formatInrFromPaise(120050)` -> `'₹1,200.50'`
 * - `formatInrFromPaise(1250000)` -> `'₹12,500.00'`
 */
export function formatInrFromPaise(paise: number): string {
  if (!Number.isSafeInteger(paise)) {
    throw new RangeError(
      `formatInrFromPaise requires a safe integer paise amount; received ${String(paise)}`,
    );
  }

  const sign = paise < 0 ? "-" : "";
  const absPaise = Math.abs(paise);
  const remainderPaise = absPaise % 100;
  const wholeRupees = (absPaise - remainderPaise) / 100;

  const formattedRupees = formatIndianIntegerString(wholeRupees);
  const paddedPaise = String(remainderPaise).padStart(2, "0");

  return `${sign}₹${formattedRupees}.${paddedPaise}`;
}
