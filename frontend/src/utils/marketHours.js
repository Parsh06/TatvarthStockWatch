/**
 * IST market-hours & tab visibility helpers to keep background polling ultra-lean
 * across Vercel Serverless (Fluid Active CPU) and Render (monthly egress).
 */

function getIstParts(now = new Date()) {
  const utcMs = now.getTime() + now.getTimezoneOffset() * 60000;
  const ist = new Date(utcMs + 5.5 * 60 * 60 * 1000);
  return {
    day: ist.getDay(), // 0 = Sun, 6 = Sat
    minutesOfDay: ist.getHours() * 60 + ist.getMinutes(),
  };
}

/** Indian equities cash market active hours (Mon–Fri, 09:00 – 16:15 IST) */
export function isIndianMarketActiveIST(now = new Date()) {
  const { day, minutesOfDay } = getIstParts(now);
  if (day === 0 || day === 6) return false;
  return minutesOfDay >= 9 * 60 && minutesOfDay <= 16 * 60 + 15;
}

/** IPO / OFS bidding & disclosure hours (Mon–Fri, 09:00 – 18:00 IST) */
export function isIpoBiddingHoursIST(now = new Date()) {
  const { day, minutesOfDay } = getIstParts(now);
  if (day === 0 || day === 6) return false;
  return minutesOfDay >= 9 * 60 && minutesOfDay <= 18 * 60;
}

export function isPageVisible() {
  return typeof document === 'undefined' || document.visibilityState === 'visible';
}
