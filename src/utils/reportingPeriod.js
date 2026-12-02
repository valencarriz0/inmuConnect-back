const reportingTimeZone = "America/Argentina/Buenos_Aires";

function dateParts(date, timeZone, hourCycle) {
  return Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    ...(hourCycle ? { era: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle } : {}),
  }).formatToParts(date).filter(({ type }) => type !== "literal").map(({ type, value }) => [type, value]));
}

function utcDate(year, month, day, hour = 0, minute = 0, second = 0) {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second);
  return date;
}

function shiftDate(date, days) {
  const [year, month, day] = date.split("-").map(Number);
  return utcDate(year, month, day + days).toISOString().split("T")[0];
}

function localMidnight(date) {
  const [year, month, day] = date.split("-").map(Number);
  const targetUtc = +utcDate(year, month, day);
  let instant = targetUtc;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const local = dateParts(new Date(instant), reportingTimeZone, "h23");
    const localYear = local.era === "BC" ? 1 - Number(local.year) : Number(local.year);
    const localAsUtc = +utcDate(
      localYear, Number(local.month), Number(local.day),
      Number(local.hour), Number(local.minute), Number(local.second),
    );
    instant = targetUtc - (localAsUtc - instant);
  }
  return new Date(instant).toISOString();
}

export function getReportingDateBounds(from, through) {
  return {
    start: from ? new Date(localMidnight(from)) : null,
    end: through ? new Date(localMidnight(shiftDate(through, 1))) : null,
  };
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
