export const DEFAULT_CURRENCIES = ['USD', 'CAD', 'INR'];
export const DEFAULT_CURRENCY = 'USD';
const supported = new Set(Intl.supportedValuesOf('currency'));
export function isCurrencyCode(value) {
 return typeof value === 'string' && supported.has(value.trim().toUpperCase());
}
export function normalizeCurrencyCode(value, fallback = DEFAULT_CURRENCY) {
 const code = String(value || '').trim().toUpperCase();
 return isCurrencyCode(code) ? code : fallback;
}
export function parseCurrencyList(value) {
 const raw = Array.isArray(value) ? value : String(value || '').split(',');
 const codes = raw.map(code => String(code).trim().toUpperCase()).filter(Boolean);
 if (!codes.length || codes.some(code => !isCurrencyCode(code))) return null;
 return [...new Set(codes)];
}
export function formatCurrencyRange(min, max, currency = DEFAULT_CURRENCY) {
 const hasMin = min != null && min !== '' && Number.isFinite(Number(min));
 const hasMax = max != null && max !== '' && Number.isFinite(Number(max));
 if (!hasMin && !hasMax) return 'Compensation discussed during interview.';
 const code = normalizeCurrencyCode(currency);
 const formatter = new Intl.NumberFormat(code === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: code, maximumFractionDigits: 0 });
 if (hasMin && hasMax) return `${formatter.format(Number(min))} - ${formatter.format(Number(max))}`;
 return hasMin ? `${formatter.format(Number(min))}+` : `Up to ${formatter.format(Number(max))}`;
}
