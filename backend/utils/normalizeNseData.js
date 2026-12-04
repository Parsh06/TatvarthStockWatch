/**
 * Parses Indian shorthand numbers ("1.31 L", "51.81 K", "2.45 Cr") or plain numeric strings.
 */
function parseIndianNumber(val, defaultMultiplierForPlainNumber = 1) {
  if (typeof val === 'number') {
    return isNaN(val) ? 0 : val * defaultMultiplierForPlainNumber;
  }
  if (val === null || val === undefined) return 0;
  const str = String(val).trim();
  if (!str || str === '-' || str === '—') return 0;

  const cleaned = str.replace(/,/g, '');
  const match = cleaned.match(/^(-?\d+(?:\.\d+)?)\s*([a-zA-Z]+)?$/);
  if (!match) {
    const num = parseFloat(cleaned);
    return isNaN(num) ? 0 : num * defaultMultiplierForPlainNumber;
  }

  const num = parseFloat(match[1]);
  if (isNaN(num)) return 0;

  const unit = (match[2] || '').toLowerCase();
  if (unit === 'k') return Math.round(num * 1_000);
  if (unit === 'l' || unit === 'lac' || unit === 'lacs' || unit === 'lakh' || unit === 'lakhs') {
    return Math.round(num * 100_000);
  }
  if (unit === 'cr' || unit === 'crs' || unit === 'crore' || unit === 'crores') {
    return Math.round(num * 10_000_000);
  }
  return num * defaultMultiplierForPlainNumber;
}

/**
 * Normalizes raw NSE item into canonical JSON object structure.
 * Standard fields: symbol, open, high, low, previousClose, ltp, percentChange, volume, value, ca
 */
function normalizeNseRow(row) {
  if (!row || typeof row !== 'object') return null;

  const symbol = row.symbol || '—';
  const openPrice = typeof row.open_price === 'number' && !isNaN(row.open_price) ? row.open_price : (parseFloat(String(row.openPrice || row.open_price || 0).replace(/,/g, '')) || 0);
  const highPrice = typeof row.high_price === 'number' && !isNaN(row.high_price) ? row.high_price : (parseFloat(String(row.highPrice || row.high_price || 0).replace(/,/g, '')) || 0);
  const lowPrice = typeof row.low_price === 'number' && !isNaN(row.low_price) ? row.low_price : (parseFloat(String(row.lowPrice || row.low_price || 0).replace(/,/g, '')) || 0);
  const prevPrice = typeof row.prev_price === 'number' && !isNaN(row.prev_price) ? row.prev_price : (parseFloat(String(row.prevPrice || row.prev_price || 0).replace(/,/g, '')) || 0);
  const ltpVal = typeof row.ltp === 'number' && !isNaN(row.ltp) ? row.ltp : (parseFloat(String(row.ltp || 0).replace(/,/g, '')) || 0);
  const perChangeVal = typeof row.perChange === 'number' && !isNaN(row.perChange) ? row.perChange : (parseFloat(String(row.perChange || row.perChangeRaw || 0).replace(/,/g, '')) || 0);
  const volumeVal = parseIndianNumber(row.tradeQuantity ?? row.trade_quantity ?? row.volume ?? 0, 1);

  // Value: prefer explicit rupee value, else parse turnover (handles "75.04 L" or numeric Lakhs)
  const rawExplicitVal = row.value ?? row.totalTradedValue;
  const rawTurnover = row.turnover ?? row.turnover_lakhs ?? row.turnoverInLakhs;
  const valueVal = rawExplicitVal !== undefined && rawExplicitVal !== null
    ? parseIndianNumber(rawExplicitVal, 1)
    : parseIndianNumber(rawTurnover ?? 0, 100_000);

  let caVal = '-';
  if (row.ca_ex_dt && row.ca_ex_dt !== '-') {
    caVal = row.ca_ex_dt;
  } else if (row.ca_purpose && row.ca_purpose !== '-') {
    caVal = row.ca_purpose;
  } else if (row.ca && row.ca !== '-') {
    caVal = row.ca;
  }

  return {
    symbol,
    open: openPrice,
    high: highPrice,
    low: lowPrice,
    previousClose: prevPrice,
    ltp: ltpVal,
    percentChange: perChangeVal,
    volume: volumeVal,
    value: valueVal,
    ca: caVal,
  };
}

/**
 * Normalizes an array of NSE items and applies type-based sorting.
 */
function normalizeNseDataset(rawList, type = 'gainer') {
  if (!Array.isArray(rawList)) return [];

  const items = rawList
    .map(normalizeNseRow)
    .filter(Boolean);

  if (type === 'gainer') {
    items.sort((a, b) => b.percentChange - a.percentChange);
  } else {
    items.sort((a, b) => a.percentChange - b.percentChange);
  }

  return items;
}

module.exports = {
  normalizeNseRow,
  normalizeNseDataset,
};
