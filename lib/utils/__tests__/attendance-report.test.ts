import {
  calculateAttendancePercentage,
  getAttendanceClassSummary,
  getEffectiveSchoolDates,
  getUnrecordedSchoolDays
} from '../attendance-report';

describe('attendance report percentages', () => {
  it('calculates status rates against effective attendance days', () => {
    expect(calculateAttendancePercentage(3, 4)).toBe(75);
    expect(calculateAttendancePercentage(14, 588, 2)).toBe(2.38);
    expect(calculateAttendancePercentage(1, 0)).toBe(0);
  });

  it('summarizes class status percentages and missing attendance records', () => {
    const summary = getAttendanceClassSummary([
      { hadir: 2, sakit: 0, izin: 1, alfa: 0, assumedHadir: 1, total: 3 },
      { hadir: 1, sakit: 1, izin: 0, alfa: 1, total: 3 }
    ], 4);

    expect(summary.totalOpportunities).toBe(8);
    expect(summary.assumedHadir).toBe(1);
    expect(summary.unrecorded).toBe(1);
    expect(summary.percentages).toEqual({
      hadir: 37.5,
      sakit: 12.5,
      izin: 12.5,
      alfa: 12.5,
      assumedHadir: 12.5
    });
  });

  it('returns zero percentages when there are no students or effective days', () => {
    expect(getAttendanceClassSummary([], 0).percentages).toEqual({
      hadir: 0,
      sakit: 0,
      izin: 0,
      alfa: 0,
      assumedHadir: 0
    });
  });

  it('counts weekdays only and excludes configured holidays', () => {
    expect(getEffectiveSchoolDates('2026-12-21', '2026-12-27', ['2026-12-24'])).toEqual([
      '2026-12-21',
      '2026-12-22',
      '2026-12-23',
      '2026-12-25'
    ]);
  });

  it('returns no school dates for invalid or reversed ranges', () => {
    expect(getEffectiveSchoolDates('2026-02-30', '2026-03-02', [])).toEqual([]);
    expect(getEffectiveSchoolDates('2026-03-02', '2026-03-01', [])).toEqual([]);
  });

  it('assumes attendance only for a class-day without an attendance document', () => {
    expect(getUnrecordedSchoolDays(
      ['2026-12-21', '2026-12-22'],
      ['class-a', 'class-b'],
      new Set(['class-a::2026-12-21', 'class-b::2026-12-22'])
    )).toEqual([
      { classId: 'class-b', date: '2026-12-21' },
      { classId: 'class-a', date: '2026-12-22' }
    ]);
  });
});
