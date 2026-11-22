const reportingTimeZone = "America/Argentina/Buenos_Aires";

function dateParts(date, timeZone, hourCycle) {
  return Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    ...(hourCycle ? { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle } : {}),
  }).formatToParts(date).filter(({ type }) => type !== "literal").map(({ type, value }) => [type, value]));
}

function shiftDate(date, days) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function localMidnight(date) {
  const [year, month, day] = date.split("-").map(Number);
  const targetUtc = Date.UTC(year, month - 1, day);
  let instant = targetUtc;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const local = dateParts(new Date(instant), reportingTimeZone, "h23");
    const localAsUtc = Date.UTC(
      Number(local.year), Number(local.month) - 1, Number(local.day),
      Number(local.hour), Number(local.minute), Number(local.second),
    );
    instant = targetUtc - (localAsUtc - instant);
  }
  return new Date(instant).toISOString();
}

export function getPeriodWindow(periodDays, now) {
  const { year, month, day } = dateParts(now, reportingTimeZone);
  const localToday = `${year}-${month}-${day}`;
  const currentStartDate = shiftDate(localToday, 1 - periodDays);
  const currentEndDate = shiftDate(localToday, 1);
  const previousStartDate = shiftDate(currentStartDate, -periodDays);
  return {
    currentStart: localMidnight(currentStartDate),
    currentEnd: localMidnight(currentEndDate),
    previousStart: localMidnight(previousStartDate),
    previousEnd: localMidnight(currentStartDate),
    currentStartDate,
    currentEndDate,
  };
}
