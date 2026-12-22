'use client';

import { useEffect, useMemo, useState } from 'react';
import { Printer } from 'lucide-react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import { Grade, TPAchievementAnalysis } from '@/types';

type ReportType = 'analysis' | 'follow-up';
type FollowUpStatus = 'direncanakan' | 'berjalan' | 'selesai';

interface FollowUpRecord {
  outcome: 'remedial' | 'pengayaan';
  initial_score: number;
  target_tps: Array<{ tp_id: string; tp_text: string; percentage: number }>;
  activity: string;
  planned_date: string;
  reassessment_score: number | null;
  notes: string;
  status: FollowUpStatus;
}

interface AssessmentReportsProps {
  grade: Grade;
  analysis: TPAchievementAnalysis[];
  followUpRecords: Record<string, FollowUpRecord>;
  kkm: number;
  kkmSaved: boolean;
  kkmLoading: boolean;
  followUpLoading: boolean;
  teacherName: string;
}

const formatNumber = (value: number) =>
  new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 }).format(value);

const formatDate = (value: string) => {
  if (!value) return '—';
  const date = new Date(`${value}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? '—'
    : new Intl.DateTimeFormat('id-ID', { dateStyle: 'long' }).format(date);
};

const printStyles = `
  .assessment-report-print { display: none; }
  @media print {
    @page { size: A4 landscape; margin: 12mm; }
    body[data-assessment-report] {
      background: #fff !important;
      print-color-adjust: exact;
      -webkit-print-color-adjust: exact;
    }
    body[data-assessment-report] > :not(#assessment-report-print) {
      display: none !important;
    }
    body[data-assessment-report] > #assessment-report-print {
      display: block !important;
      position: static;
      width: auto;
      padding: 0;
      background: #fff;
      color: #172033;
      font: 9pt Arial, sans-serif;
    }
    #assessment-report-print h1 { margin: 8px 0 4px; font-size: 19pt; text-align: center; }
    #assessment-report-print h2 { margin: 18px 0 8px; font-size: 11pt; }
    #assessment-report-print p { margin: 3px 0; }
    #assessment-report-print .report-brand {
      border-bottom: 1px solid #94a3b8;
      padding-bottom: 7px;
      color: #334155;
      font-size: 8pt;
      font-weight: 700;
      letter-spacing: .04em;
    }
    #assessment-report-print .report-subtitle { margin-bottom: 14px; text-align: center; color: #475569; }
    #assessment-report-print .report-meta {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 5px 16px;
      border: 1px solid #cbd5e1;
      padding: 9px;
    }
    #assessment-report-print .report-meta strong { display: inline-block; min-width: 105px; }
    #assessment-report-print .report-summary {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      margin: 8px 0 12px;
    }
    #assessment-report-print .report-summary > div {
      border: 1px solid #cbd5e1;
      padding: 8px;
    }
    #assessment-report-print .report-summary strong { display: block; margin-top: 3px; font-size: 13pt; }
    #assessment-report-print table { width: 100%; border-collapse: collapse; table-layout: auto; }
    #assessment-report-print th,
    #assessment-report-print td {
      border: 1px solid #cbd5e1;
      padding: 5px 6px;
      text-align: left;
      vertical-align: top;
    }
    #assessment-report-print th { background: #e2e8f0 !important; font-weight: 700; }
    #assessment-report-print .report-number { text-align: center; white-space: nowrap; }
    #assessment-report-print thead { display: table-header-group; }
    #assessment-report-print tr { break-inside: avoid; page-break-inside: avoid; }
    #assessment-report-print .report-note { margin-top: 8px; color: #475569; font-size: 8pt; }
    #assessment-report-print .report-signatures {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 24px;
      margin-top: 24px;
      page-break-inside: avoid;
    }
    #assessment-report-print .report-signature { min-height: 82px; }
    #assessment-report-print .report-signature-name { margin-top: 48px; font-weight: 700; text-decoration: underline; }
    #assessment-report-print .report-footer {
      margin-top: 14px;
      border-top: 1px solid #cbd5e1;
      padding-top: 5px;
      color: #64748b;
      font-size: 8pt;
    }
  }
`;

export default function AssessmentReports({
  grade,
  analysis,
  followUpRecords,
  kkm,
  kkmSaved,
  kkmLoading,
  followUpLoading,
  teacherName,
}: AssessmentReportsProps) {
  const [reportType, setReportType] = useState<ReportType | null>(null);
  const [portalReady, setPortalReady] = useState(false);

  const classSummary = useMemo(() => {
    const scores = analysis.map(student => student.overall_percentage);
    const passingCount = scores.filter(score => score >= kkm).length;
    return {
      count: scores.length,
      passingCount,
      remedialCount: scores.length - passingCount,
      average: scores.length > 0
        ? scores.reduce((sum, score) => sum + score, 0) / scores.length
        : 0,
      highest: scores.length > 0 ? Math.max(...scores) : 0,
      lowest: scores.length > 0 ? Math.min(...scores) : 0,
    };
  }, [analysis, kkm]);

  const tpSummary = useMemo(() => {
    const grouped = new Map<string, {
      text: string;
      totalPercentage: number;
      studentCount: number;
      studentsBelowThreshold: number;
    }>();

    analysis.forEach(student => {
      student.tp_analysis.forEach(tp => {
        const key = tp.tp_id || tp.tp_text;
        const current = grouped.get(key) ?? {
          text: tp.tp_text,
          totalPercentage: 0,
          studentCount: 0,
          studentsBelowThreshold: 0,
        };
        current.totalPercentage += tp.percentage;
        current.studentCount += 1;
        if (tp.percentage < 70) current.studentsBelowThreshold += 1;
        grouped.set(key, current);
      });
    });

    return Array.from(grouped.values())
      .map(tp => ({
        ...tp,
        average: tp.studentCount > 0 ? tp.totalPercentage / tp.studentCount : 0,
      }))
      .sort((a, b) => a.text.localeCompare(b.text, 'id'));
  }, [analysis]);

  const questionSummary = useMemo(() => {
    const grouped = new Map<string, {
      number: number;
      type: string;
      score: number;
      maximum: number;
      studentCount: number;
    }>();

    analysis.forEach(student => {
      const seenQuestions = new Set<string>();
      student.tp_analysis.forEach(tp => {
        tp.questions.forEach(question => {
          const key = `${question.type}-${question.number}`;
          if (seenQuestions.has(key) || question.max_score <= 0) return;
          seenQuestions.add(key);

          const current = grouped.get(key) ?? {
            number: question.number,
            type: question.type,
            score: 0,
            maximum: 0,
            studentCount: 0,
          };
          current.score += question.student_score;
          current.maximum += question.max_score;
          current.studentCount += 1;
          grouped.set(key, current);
        });
      });
    });

    return Array.from(grouped.values()).sort((a, b) =>
      a.number - b.number || a.type.localeCompare(b.type, 'id')
    );
  }, [analysis]);

  const followUpSummary = useMemo(() => {
    const records = analysis
      .map(student => followUpRecords[student.student_id])
      .filter((record): record is FollowUpRecord => Boolean(record));
    return {
      remedial: records.filter(record => record.outcome === 'remedial').length,
      enrichment: records.filter(record => record.outcome === 'pengayaan').length,
      completed: records.filter(record => record.status === 'selesai').length,
      missing: Math.max(0, analysis.length - records.length),
    };
  }, [analysis, followUpRecords]);

  useEffect(() => {
    setPortalReady(true);
    const clearPrintState = () => {
      delete document.body.dataset.assessmentReport;
      setReportType(null);
    };
    window.addEventListener('afterprint', clearPrintState);
    return () => {
      window.removeEventListener('afterprint', clearPrintState);
      delete document.body.dataset.assessmentReport;
    };
  }, []);

  const printReport = (type: ReportType) => {
    document.body.dataset.assessmentReport = type;
    setReportType(type);
    window.setTimeout(() => window.print(), 150);
  };

  const printedDate = new Intl.DateTimeFormat('id-ID', { dateStyle: 'long' }).format(new Date());
  const assessmentName = grade.exam_name || grade.exam_title || 'Asesmen';
  const teacher = teacherName || '____________________________';

  return (
    <>
      <section className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">Laporan hasil asesmen</h2>
          <p className="mt-1 text-sm text-slate-600">
            Cetak laporan analisis ketuntasan atau dokumentasi program tindak lanjut.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            type="button"
            variant="outline"
            onClick={() => printReport('analysis')}
            disabled={Boolean(reportType) || kkmLoading || !kkmSaved}
          >
            <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
            Cetak Laporan Analisis
          </Button>
          <Button
            type="button"
            onClick={() => printReport('follow-up')}
            disabled={Boolean(reportType) || kkmLoading || followUpLoading || !kkmSaved}
          >
            <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
            Cetak Laporan Tindak Lanjut
          </Button>
        </div>
        {followUpLoading && (
          <p role="status" className="text-xs text-slate-600 sm:basis-full">
            Memuat catatan tindak lanjut...
          </p>
        )}
        {!kkmLoading && !kkmSaved && (
          <p className="text-xs text-amber-800 sm:basis-full">
            Simpan KKM terlebih dahulu agar laporan menggunakan kriteria ketuntasan yang sudah dikonfirmasi.
          </p>
        )}
      </section>

      {portalReady && createPortal(
        <div id="assessment-report-print" className="assessment-report-print">
          {reportType && (
            <>
            <header>
              <p className="report-brand">EDTECH WORKSPACE · SISTEM INFORMASI HASIL BELAJAR</p>
              <h1>
                {reportType === 'analysis'
                  ? 'LAPORAN ANALISIS HASIL ULANGAN'
                  : 'LAPORAN TINDAK LANJUT REMEDIAL DAN PENGAYAAN'}
              </h1>
              <p className="report-subtitle">
                {assessmentName} · {grade.subject || 'Mata pelajaran'} · Tahun ajaran: __________________
              </p>
              <div className="report-meta">
                <p><strong>Satuan Pendidikan</strong> ______________________________</p>
                <p><strong>Kelas</strong> {grade.class_name || '—'}</p>
                <p><strong>Semester</strong> {grade.semester ? `Semester ${grade.semester}` : '—'}</p>
                <p><strong>Mata Pelajaran</strong> {grade.subject || '—'}</p>
                <p><strong>KKM Digunakan</strong> {formatNumber(kkm)}</p>
                <p><strong>Guru Pengampu</strong> {teacher}</p>
                <p><strong>Nama Ulangan</strong> {assessmentName}</p>
                <p><strong>Tanggal Pelaksanaan</strong> __________________</p>
                <p><strong>Jumlah Siswa</strong> {analysis.length}</p>
                <p><strong>Tanggal Cetak</strong> {printedDate}</p>
              </div>
            </header>

            {reportType === 'analysis' ? (
              <>
                <h2>Ringkasan Hasil Kelas</h2>
                <div className="report-summary">
                  <div>Jumlah peserta<strong>{classSummary.count} siswa</strong></div>
                  <div>Tuntas (nilai ≥ KKM)<strong>{classSummary.passingCount} siswa</strong></div>
                  <div>Belum tuntas (nilai &lt; KKM)<strong>{classSummary.remedialCount} siswa</strong></div>
                  <div>Rata-rata nilai<strong>{formatNumber(classSummary.average)}</strong></div>
                </div>
                <p>
                  Nilai tertinggi: <strong>{formatNumber(classSummary.highest)}</strong>
                  {' · '}
                  Nilai terendah: <strong>{formatNumber(classSummary.lowest)}</strong>
                  {' · '}KKM: <strong>{formatNumber(kkm)}</strong>
                </p>

                <h2>Rekap Ketuntasan Per Siswa</h2>
                <table>
                  <thead>
                    <tr>
                      <th className="report-number">No.</th>
                      <th>Nama Siswa</th>
                      <th className="report-number">Nilai Akhir</th>
                      <th>Status Ketuntasan</th>
                      <th>TP dengan capaian di bawah 70%</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysis.map((student, index) => {
                      const weakTPs = student.tp_analysis.filter(tp => tp.percentage < 70);
                      return (
                        <tr key={student.id}>
                          <td className="report-number">{index + 1}</td>
                          <td>{student.student_name}</td>
                          <td className="report-number">{formatNumber(student.overall_percentage)}</td>
                          <td>{student.overall_percentage >= kkm ? 'Tuntas' : 'Belum tuntas'}</td>
                          <td>
                            {student.tp_analysis.length === 0
                              ? 'Pemetaan TP tidak tersedia'
                              : weakTPs.length > 0
                                ? weakTPs.map(tp => `${tp.tp_text} (${formatNumber(tp.percentage)}%)`).join('; ')
                                : 'Tidak ada TP di bawah 70%'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>

                <h2>Ringkasan Ketercapaian Tujuan Pembelajaran</h2>
                {tpSummary.length > 0 ? (
                  <table>
                    <thead>
                      <tr>
                        <th className="report-number">No.</th>
                        <th>Tujuan Pembelajaran</th>
                        <th className="report-number">Rata-rata capaian</th>
                        <th className="report-number">Siswa di bawah 70%</th>
                        <th className="report-number">Siswa dianalisis</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tpSummary.map((tp, index) => (
                        <tr key={`${tp.text}-${index}`}>
                          <td className="report-number">{index + 1}</td>
                          <td>{tp.text}</td>
                          <td className="report-number">{formatNumber(tp.average)}%</td>
                          <td className="report-number">{tp.studentsBelowThreshold}</td>
                          <td className="report-number">{tp.studentCount}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="report-note">Data pemetaan TP tidak tersedia; laporan menampilkan ketuntasan nilai saja.</p>
                )}

                {questionSummary.length > 0 && (
                  <>
                    <h2>Ringkasan Capaian Butir Soal yang Terpetakan</h2>
                    <table>
                      <thead>
                        <tr>
                          <th className="report-number">No. Soal</th>
                          <th>Bentuk</th>
                          <th className="report-number">Rata-rata perolehan</th>
                          <th className="report-number">Siswa dianalisis</th>
                        </tr>
                      </thead>
                      <tbody>
                        {questionSummary.map(question => (
                          <tr key={`${question.type}-${question.number}`}>
                            <td className="report-number">{question.number}</td>
                            <td>{question.type === 'PG' ? 'Pilihan ganda' : 'Uraian'}</td>
                            <td className="report-number">
                              {formatNumber(question.maximum > 0 ? (question.score / question.maximum) * 100 : 0)}%
                            </td>
                            <td className="report-number">{question.studentCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </>
                )}
                <p className="report-note">
                  Status tuntas dihitung dari nilai akhir yang mencapai KKM. Analisis TP dan butir hanya mencakup data yang memiliki pemetaan.
                  TP di bawah 70% ditandai sebagai prioritas remedial sesuai kriteria aplikasi.
                </p>
              </>
            ) : (
              <>
                <h2>Ringkasan Tindak Lanjut</h2>
                <div className="report-summary">
                  <div>Belum tuntas (nilai &lt; KKM)<strong>{classSummary.remedialCount} siswa</strong></div>
                  <div>Program remedial tercatat<strong>{followUpSummary.remedial} siswa</strong></div>
                  <div>Program pengayaan tercatat<strong>{followUpSummary.enrichment} siswa</strong></div>
                  <div>Program selesai<strong>{followUpSummary.completed} siswa</strong></div>
                </div>
                <p>
                  Catatan program belum tersedia: <strong>{followUpSummary.missing} siswa</strong>.
                  Status ketuntasan awal dihitung terpisah dari status program.
                </p>

                <h2>Daftar Program Per Siswa</h2>
                <table>
                  <thead>
                    <tr>
                      <th className="report-number">No.</th>
                      <th>Nama Siswa</th>
                      <th className="report-number">Nilai Awal</th>
                      <th>Status Awal</th>
                      <th>Program</th>
                      <th>TP Sasaran</th>
                      <th>Bentuk Kegiatan</th>
                      <th>Tanggal Pelaksanaan</th>
                      <th className="report-number">Nilai Asesmen Ulang</th>
                      <th>Status Program</th>
                      <th>Catatan</th>
                    </tr>
                  </thead>
                  <tbody>
                    {analysis.map((student, index) => {
                      const record = followUpRecords[student.student_id];
                      return (
                        <tr key={student.id}>
                          <td className="report-number">{index + 1}</td>
                          <td>{student.student_name}</td>
                          <td className="report-number">{formatNumber(student.overall_percentage)}</td>
                          <td>{student.overall_percentage >= kkm ? 'Tuntas' : 'Belum tuntas'}</td>
                          <td>{record ? (record.outcome === 'remedial' ? 'Remedial' : 'Pengayaan') : 'Belum dicatat'}</td>
                          <td>{record?.target_tps?.map(tp => tp.tp_text).join('; ') || '—'}</td>
                          <td>{record?.activity || '—'}</td>
                          <td>{formatDate(record?.planned_date || '')}</td>
                          <td className="report-number">
                            {record?.reassessment_score == null ? '—' : formatNumber(record.reassessment_score)}
                          </td>
                          <td>
                            {!record
                              ? 'Belum dicatat'
                              : record.status === 'selesai'
                                ? 'Selesai'
                                : record.status === 'berjalan'
                                  ? 'Sedang berjalan'
                                  : 'Direncanakan'}
                          </td>
                          <td>{record?.notes || '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="report-note">
                  Siswa yang tuntas tidak otomatis dianggap telah mengikuti pengayaan. Nilai asesmen ulang dicatat terpisah dari nilai awal.
                </p>
              </>
            )}

            <div className="report-signatures">
              <div className="report-signature">
                <p>Mengetahui,</p>
                <p>Kepala Sekolah</p>
                <p className="report-signature-name">____________________________</p>
                <p>NIP. ________________________</p>
              </div>
              <div className="report-signature">
                <p>Guru Pengampu,</p>
                <p>&nbsp;</p>
                <p className="report-signature-name">{teacher}</p>
                <p>NIP. ________________________</p>
              </div>
            </div>
            <p className="report-footer">
              Dokumen dicetak dari EdTech Workspace pada {printedDate}. Satuan pendidikan dan identitas pengesah perlu dilengkapi sebelum digunakan.
            </p>
            </>
          )}
        </div>,
        document.body
      )}
      <style>{printStyles}</style>
    </>
  );
}
