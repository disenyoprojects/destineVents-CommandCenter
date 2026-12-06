// Pesos to the centavo: whole amounts stay whole (₱1,500), anything with
// centavos shows exactly two (₱8,985.50), and the minus sign comes first
// (-₱1,588.29). Averages used to print as ₱10,573.786.
export function formatCurrency(n: any): string {
  const v = Math.round((+n || 0) * 100) / 100;
  const whole = Number.isInteger(v);
  const text = Math.abs(v).toLocaleString('en-PH', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${v < 0 ? '-' : ''}₱${text}`;
}

export function formatNumber(n: any): string {
  return (+n || 0).toLocaleString('en-PH');
}

export function formatBytes(b: number): string {
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return Math.round(b / 1024) + ' KB';
  return (b / 1024 / 1024).toFixed(1) + ' MB';
}

export function formatPercentage(n: number, total: number): string {
  if (!total) return '0%';
  return Math.round((n / total) * 100) + '%';
}

export function capitalize(str: string): string {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

export function pluralize(count: number, singular: string, plural?: string): string {
  return count === 1 ? singular : plural || singular + 's';
}
