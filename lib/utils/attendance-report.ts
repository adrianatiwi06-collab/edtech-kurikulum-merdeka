export interface AttendanceCounts {
  hadir: number;
  sakit: number;
  izin: number;
  alfa: number;
  assumedHadir?: number;
  total: number;
}

export interface AttendancePercentages {
  hadir: number;
  sakit: number;
  izin: number;
  alfa: number;
  assumedHadir: number;
}

function parseIsoDate(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;

  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    return null;
  }

  return timestamp;
}

export function getEffectiveSchoolDates(
  startDate: string,
  endDate: string,
  holidayDates: readonly string[]
): string[] {
  const start = parseIsoDate(startDate);
  const end = parseIsoDate(endDate);
  if (start === null || end === null || start > end) return [];

  const holidays = new Set(holidayDates);
  const dates: string[] = [];

  for (let timestamp = start; timestamp <= end; timestamp += 86_400_000) {
    const date = new Date(timestamp).toISOString().slice(0, 10);
    const weekday = new Date(timestamp).getUTCDay();

    if (weekday !== 0 && weekday !== 6 && !holidays.has(date)) {
      dates.push(date);
    }
  }

  return dates;
}

export interface UnrecordedSchoolDay {
  classId: string;
  date: string;
}

export function getUnrecordedSchoolDays(
  effectiveDates: readonly string[],
  classIds: readonly string[],
  recordedClassDates: ReadonlySet<string>
): UnrecordedSchoolDay[] {
  const unrecordedDays: UnrecordedSchoolDay[] = [];

  effectiveDates.forEach((date) => {
    classIds.forEach((classId) => {
      if (!recordedClassDates.has(`${classId}::${date}`)) {
        unrecordedDays.push({ classId, date });
      }
    });
  });

  return unrecordedDays;
}

export function calculateAttendancePercentage(
  count: number,
  denominator: number,
  decimalPlaces = 1
): number {
  if (!Number.isFinite(count) || !Number.isFinite(denominator) || denominator <= 0) return 0;
  return Number(((count / denominator) * 100).toFixed(decimalPlaces));
}

export function getAttendanceClassSummary(
  students: readonly AttendanceCounts[],
  effectiveDays: number
) {
  const days = Number.isFinite(effectiveDays) && effectiveDays > 0 ? effectiveDays : 0;
  const totals = students.reduce(
    (result, student) => ({
      hadir: result.hadir + student.hadir,
      sakit: result.sakit + student.sakit,
      izin: result.izin + student.izin,
      alfa: result.alfa + student.alfa,
      assumedHadir: result.assumedHadir + (student.assumedHadir ?? 0),
      totalRecords: result.totalRecords + student.total
    }),
    { hadir: 0, sakit: 0, izin: 0, alfa: 0, assumedHadir: 0, totalRecords: 0 }
  );
  const totalOpportunities = students.length * days;

  const percentages: AttendancePercentages = {
    hadir: calculateAttendancePercentage(totals.hadir, totalOpportunities),
    sakit: calculateAttendancePercentage(totals.sakit, totalOpportunities),
    izin: calculateAttendancePercentage(totals.izin, totalOpportunities),
    alfa: calculateAttendancePercentage(totals.alfa, totalOpportunities),
    assumedHadir: calculateAttendancePercentage(totals.assumedHadir, totalOpportunities)
  };

  return {
    ...totals,
    totalStudents: students.length,
    effectiveDays: days,
    totalOpportunities,
    assumedHadir: totals.assumedHadir,
    unrecorded: Math.max(totalOpportunities - totals.totalRecords - totals.assumedHadir, 0),
    percentages
  };
}
