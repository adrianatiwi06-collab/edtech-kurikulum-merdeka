'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/lib/firebase';
import {
  calculateAttendancePercentage,
  getAttendanceClassSummary,
  getEffectiveSchoolDates,
  getUnrecordedSchoolDays
} from '@/lib/utils/attendance-report';
import { collection, getDocs, query, where } from 'firebase/firestore';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Loader2,
  Search,
  Download,
  Calendar,
  BookOpen,
  X,
  FileText,
  Users,
  UserCheck,
  UserX,
  CheckCircle2,
  Clock3,
  Activity,
  ArrowRight,
} from 'lucide-react';

import {
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  LineChart,
  Line,
  Legend,
  CartesianGrid,
} from 'recharts';

import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

interface Class {
  id: string;
  name: string;
}

type AttendanceStatus = 'Hadir' | 'Sakit' | 'Izin' | 'Alfa';

interface AttendanceDetail {
  studentId: string;
  studentName: string;
  studentNisn?: string;
  status: AttendanceStatus | string;
}

interface AttendanceDocument {
  id: string;
  user_id?: string;
  tanggal?: string;
  class_id?: string;
  class_name?: string;
  detail_absensi?: AttendanceDetail[];
  rekap_absensi?: {
    hadir?: number;
    sakit?: number;
    izin?: number;
    alfa?: number;
  };
}

interface AbsenceRecord {
  tanggal: string;
  status: AttendanceStatus | string;
}

interface StudentStat {
  id: string;
  classId: string;
  nis: string;
  name: string;
  className: string;
  hadir: number;
  assumedHadir: number;
  sakit: number;
  izin: number;
  alfa: number;
  total: number;
  history: AbsenceRecord[];
}

interface TrendItem {
  tanggal: string;
  Hadir: number;
  AsumsiHadir: number;
  TidakHadir: number;
}

interface MissingAttendanceDay {
  classId: string;
  className: string;
  date: string;
}

const COLORS = ['#16a34a', '#eab308', '#2563eb', '#dc2626', '#64748b'];

const normalizeStatus = (value: unknown): AttendanceStatus | null => {
  const status = String(value ?? '').trim().toLowerCase();

  if (status === 'hadir') return 'Hadir';
  if (status === 'sakit') return 'Sakit';
  if (status === 'izin') return 'Izin';
  if (status === 'alfa' || status === 'alpha') return 'Alfa';

  return null;
};

const formatDate = (value: string) => {
  if (!value) return '-';

  const [year, month, day] = value.split('-');
  if (!year || !month || !day) return value;

  return `${day}/${month}/${year}`;
};

export default function RekapKehadiranPage() {
  const { user } = useAuth();

  const [loading, setLoading] = useState(false);
  const [loadingClasses, setLoadingClasses] = useState(false);

  const [classes, setClasses] = useState<Class[]>([]);
  const [studentData, setStudentData] = useState<StudentStat[]>([]);
  const [totalHariEfektif, setTotalHariEfektif] = useState(0);

  const [pieData, setPieData] = useState<{ name: string; value: number }[]>([]);
  const [barData, setBarData] = useState<{ name: string; Jumlah: number }[]>([]);
  const [trendData, setTrendData] = useState<TrendItem[]>([]);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<StudentStat | null>(null);
  const [missingAttendanceDays, setMissingAttendanceDays] = useState<MissingAttendanceDay[]>([]);
  const [isMissingAttendanceModalOpen, setIsMissingAttendanceModalOpen] = useState(false);

  const today = new Date();
  const firstDay = new Date(today.getFullYear(), today.getMonth(), 1).toLocaleDateString('en-CA');
  const lastDay = new Date(today.getFullYear(), today.getMonth() + 1, 0).toLocaleDateString('en-CA');

  const [startDate, setStartDate] = useState(firstDay);
  const [endDate, setEndDate] = useState(lastDay);
  const [selectedClass, setSelectedClass] = useState('');

  useEffect(() => {
    if (user) {
      loadClasses();
    }
  }, [user]);

  const loadClasses = async () => {
    if (!user) return;
    setLoadingClasses(true);

    try {
      const q = query(collection(db, 'classes'), where('user_id', '==', user.uid));
      const querySnapshot = await getDocs(q);
      const classesData: Class[] = [];

      querySnapshot.forEach((doc) => {
        const data = doc.data();
        classesData.push({
          id: doc.id,
          name: String(data.name ?? data.nama ?? ''),
        });
      });

      classesData.sort((a, b) =>
        a.name.localeCompare(b.name, 'id', { numeric: true, sensitivity: 'base' })
      );

      setClasses(classesData);
    } catch (error) {
      console.error('Gagal memuat kelas:', error);
      alert('Gagal memuat daftar kelas.');
    } finally {
      setLoadingClasses(false);
    }
  };

  const handleSearch = async () => {
    if (!user) {
      alert('Sesi pengguna belum tersedia.');
      return;
    }

    if (!startDate || !endDate) {
      alert('Mohon isi rentang tanggal terlebih dahulu.');
      return;
    }

    if (startDate > endDate) {
      alert('Tanggal mulai tidak boleh lebih besar dari tanggal selesai.');
      return;
    }

    setLoading(true);

    try {
      const rosterClasses = selectedClass
        ? classes.filter((classItem) => classItem.id === selectedClass)
        : classes;
      const rosterSnapshots = await Promise.all(
        rosterClasses.map((classItem) =>
          getDocs(collection(db, 'classes', classItem.id, 'students'))
        )
      );
      const stats: Record<string, StudentStat> = {};
      const classStudentKeys: Record<string, string[]> = {};

      rosterSnapshots.forEach((snapshot, index) => {
        const classId = rosterClasses[index].id;
        const className = rosterClasses[index].name;
        classStudentKeys[classId] = [];

        snapshot.forEach((studentDoc) => {
          const student = studentDoc.data();
          const studentId = studentDoc.id;
          const studentKey = `${classId}::${studentId}`;
          stats[studentKey] = {
            id: studentKey,
            classId,
            nis: String(student.nisn ?? student.nis ?? '---'),
            name: String(student.name ?? student.nama ?? 'Tanpa Nama'),
            className,
            hadir: 0,
            assumedHadir: 0,
            sakit: 0,
            izin: 0,
            alfa: 0,
            total: 0,
            history: [],
          };
          classStudentKeys[classId].push(studentKey);
        });
      });

      const q = query(collection(db, 'absensi'), where('user_id', '==', user.uid));
      const holidaysQuery = query(
        collection(db, 'holidays'),
        where('user_id', '==', user.uid)
      );
      const [querySnapshot, holidaysSnapshot] = await Promise.all([
        getDocs(q),
        getDocs(holidaysQuery),
      ]);
      const holidayDates = holidaysSnapshot.docs.map((holidayDoc) =>
        String(holidayDoc.data().date ?? '')
      );
      const currentDate = new Date();
      const todayDate = [
        currentDate.getFullYear(),
        String(currentDate.getMonth() + 1).padStart(2, '0'),
        String(currentDate.getDate()).padStart(2, '0'),
      ].join('-');
      const effectiveEndDate = endDate < todayDate ? endDate : todayDate;
      const effectiveDates = getEffectiveSchoolDates(
        startDate,
        effectiveEndDate,
        holidayDates
      );
      const effectiveDateSet = new Set(effectiveDates);
      const recordedClassDates = new Set<string>();

      let tHadir = 0;
      let tAssumedHadir = 0;
      let tSakit = 0;
      let tIzin = 0;
      let tAlfa = 0;

      const trendMap: Record<string, TrendItem> = {};
      const getTrendItem = (tanggal: string) => {
        if (!trendMap[tanggal]) {
          trendMap[tanggal] = { tanggal, Hadir: 0, AsumsiHadir: 0, TidakHadir: 0 };
        }
        return trendMap[tanggal];
      };

      querySnapshot.forEach((doc) => {
        const data = doc.data() as Omit<AttendanceDocument, 'id'>;

        const tanggal = String(data.tanggal ?? '');
        const classId = String(data.class_id ?? '');

        if (!effectiveDateSet.has(tanggal)) return;
        if (selectedClass && classId !== selectedClass) return;

        recordedClassDates.add(`${classId}::${tanggal}`);

        const details = Array.isArray(data.detail_absensi) ? data.detail_absensi : [];
        const trendItem = getTrendItem(tanggal);

        details.forEach((record) => {
          const status = normalizeStatus(record.status);
          if (!status) return;

          const studentId = String(record.studentId ?? '');
          if (!studentId) return;

          const studentKey = `${classId}::${studentId}`;
          if (!stats[studentKey]) {
            stats[studentKey] = {
              id: studentKey,
              classId,
              nis: String(record.studentNisn ?? '---'),
              name: String(record.studentName ?? 'Tanpa Nama'),
              className: String(data.class_name ?? ''),
              hadir: 0,
              assumedHadir: 0,
              sakit: 0,
              izin: 0,
              alfa: 0,
              total: 0,
              history: [],
            };
          }

          if (record.studentNisn && String(record.studentNisn).trim() !== '') {
            stats[studentKey].nis = String(record.studentNisn);
          }

          if (status === 'Hadir') {
            stats[studentKey].hadir++;
            tHadir++;
            trendItem.Hadir++;
          }

          if (status === 'Sakit') {
            stats[studentKey].sakit++;
            tSakit++;
            trendItem.TidakHadir++;
            stats[studentKey].history.push({ tanggal, status });
          }

          if (status === 'Izin') {
            stats[studentKey].izin++;
            tIzin++;
            trendItem.TidakHadir++;
            stats[studentKey].history.push({ tanggal, status });
          }

          if (status === 'Alfa') {
            stats[studentKey].alfa++;
            tAlfa++;
            trendItem.TidakHadir++;
            stats[studentKey].history.push({ tanggal, status });
          }

          stats[studentKey].total++;
        });
      });

      const unrecordedClassDays = getUnrecordedSchoolDays(
        effectiveDates,
        rosterClasses.map((classItem) => classItem.id),
        recordedClassDates
      );
      const classNames = new Map(
        rosterClasses.map((classItem) => [classItem.id, classItem.name])
      );
      setMissingAttendanceDays(unrecordedClassDays.map(({ classId, date }) => ({
        classId,
        className: classNames.get(classId) ?? classId,
        date,
      })));
      unrecordedClassDays.forEach(({ classId, date }) => {
        const studentKeys = classStudentKeys[classId] ?? [];
        studentKeys.forEach((studentKey) => {
          stats[studentKey].assumedHadir++;
          tAssumedHadir++;
        });
        getTrendItem(date).AsumsiHadir += studentKeys.length;
      });

      setTotalHariEfektif(effectiveDates.length);

      const finalData = Object.values(stats).sort((a, b) =>
        a.name.localeCompare(b.name, 'id')
      );

      setStudentData(finalData);

      setPieData([
        { name: 'Hadir (tercatat)', value: tHadir },
        { name: 'Sakit', value: tSakit },
        { name: 'Izin', value: tIzin },
        { name: 'Alfa', value: tAlfa },
        { name: 'Diasumsikan Hadir', value: tAssumedHadir },
      ]);

      setBarData([
        { name: 'Sakit', Jumlah: tSakit },
        { name: 'Izin', Jumlah: tIzin },
        { name: 'Alfa', Jumlah: tAlfa },
      ]);

      const sortedTrend = Object.values(trendMap).sort(
        (a, b) => new Date(a.tanggal).getTime() - new Date(b.tanggal).getTime()
      );

      setTrendData(sortedTrend.map((item) => ({ ...item, tanggal: formatDate(item.tanggal) })));
    } catch (error: any) {
      console.error('Gagal memuat rekap absensi:', error);
      const message = error?.code === 'permission-denied'
        ? 'Akses Firestore ditolak. Periksa Rules untuk data kelas, absensi, dan hari libur.'
        : 'Gagal memuat rekap kehadiran atau kalender hari libur.';
      alert(message);
    } finally {
      setLoading(false);
    }
  };

  const openModal = (student: StudentStat) => {
    setSelectedStudent(student);
    setIsModalOpen(true);
  };

  const closeModal = () => {
    setIsModalOpen(false);
    setSelectedStudent(null);
  };

  const getPieValue = (name: string) =>
    pieData.find((item) => item.name === name)?.value ?? 0;

  const exportToExcel = () => {
    if (studentData.length === 0) {
      alert('Tidak ada data untuk diexport!');
      return;
    }

    const classSummary = getAttendanceClassSummary(studentData, totalHariEfektif);
    const formatPercentage = (value: number) => `${value.toFixed(2)}%`;

    const exportData: any[] = studentData.map((student, index) => {
      return {
        No: index + 1,
        NIS: student.nis,
        'Nama Lengkap': student.name,
        Kelas: student.className,
        Periode: `${formatDate(startDate)} s/d ${formatDate(endDate)}`,
        'Kesempatan Hadir': totalHariEfektif,
        Hadir: student.hadir,
        'Persentase Kehadiran': formatPercentage(
          calculateAttendancePercentage(
            student.hadir,
            totalHariEfektif,
            2
          )
        ),
        Sakit: student.sakit,
        'Persentase Sakit': formatPercentage(
          calculateAttendancePercentage(student.sakit, totalHariEfektif, 2)
        ),
        Izin: student.izin,
        'Persentase Izin': formatPercentage(
          calculateAttendancePercentage(student.izin, totalHariEfektif, 2)
        ),
        Alfa: student.alfa,
        'Persentase Alfa': formatPercentage(
          calculateAttendancePercentage(student.alfa, totalHariEfektif, 2)
        ),
      };
    });

    exportData.push({});
    exportData.push({
      No: '',
      NIS: '',
      'Nama Lengkap': 'RINGKASAN KELAS',
      Kelas: '',
      Periode: `${formatDate(startDate)} s/d ${formatDate(endDate)}`,
      'Kesempatan Hadir': classSummary.totalOpportunities,
      Hadir: classSummary.hadir,
      'Persentase Kehadiran': formatPercentage(
        calculateAttendancePercentage(
          classSummary.hadir,
          classSummary.totalOpportunities,
          2
        )
      ),
      Sakit: classSummary.sakit,
      'Persentase Sakit': formatPercentage(
        calculateAttendancePercentage(classSummary.sakit, classSummary.totalOpportunities, 2)
      ),
      Izin: classSummary.izin,
      'Persentase Izin': formatPercentage(
        calculateAttendancePercentage(classSummary.izin, classSummary.totalOpportunities, 2)
      ),
      Alfa: classSummary.alfa,
      'Persentase Alfa': formatPercentage(
        calculateAttendancePercentage(classSummary.alfa, classSummary.totalOpportunities, 2)
      ),
    });
    exportData.push({
      No: '',
      NIS: '',
      'Nama Lengkap': `Rumus persentase per siswa: status tercatat ÷ hari efektif × 100%. Rumus persentase kelas: jumlah status tercatat ÷ (hari efektif × jumlah siswa) × 100%. Kesempatan kelas: ${classSummary.effectiveDays} × ${classSummary.totalStudents} = ${classSummary.totalOpportunities}.`,
      Kelas: '',
      Periode: `${formatDate(startDate)} s/d ${formatDate(endDate)}`,
    });

    exportData.push({});
    const todayStr = new Intl.DateTimeFormat('id-ID', {
      day: '2-digit', month: 'long', year: 'numeric',
    }).format(new Date());

    exportData.push({
      No: '', NIS: '', 'Nama Lengkap': 'Mengetahui,', Kelas: '', Periode: `Nusawangkal, ${todayStr}`,
      'Kesempatan Hadir': '', Hadir: '', 'Persentase Kehadiran': '',
      Sakit: '', 'Persentase Sakit': '', Izin: '', 'Persentase Izin': '',
      Alfa: '', 'Persentase Alfa': '',
    });
    exportData.push({
      No: '', NIS: '', 'Nama Lengkap': 'Kepala Sekolah', Kelas: '', Periode: 'Guru Kelas',
      'Kesempatan Hadir': '', Hadir: '', 'Persentase Kehadiran': '',
      Sakit: '', 'Persentase Sakit': '', Izin: '', 'Persentase Izin': '',
      Alfa: '', 'Persentase Alfa': '',
    });
    exportData.push({});
    exportData.push({});
    exportData.push({});
    exportData.push({
      No: '', NIS: '', 'Nama Lengkap': '(......................................................)', Kelas: '', Periode: '(......................................................)',
      'Kesempatan Hadir': '', Hadir: '', 'Persentase Kehadiran': '',
      Sakit: '', 'Persentase Sakit': '', Izin: '', 'Persentase Izin': '',
      Alfa: '', 'Persentase Alfa': '',
    });
    exportData.push({
      No: '', NIS: '', 'Nama Lengkap': 'NIP.', Kelas: '', Periode: 'NIP.',
      'Kesempatan Hadir': '', Hadir: '', 'Persentase Kehadiran': '',
      Sakit: '', 'Persentase Sakit': '', Izin: '', 'Persentase Izin': '',
      Alfa: '', 'Persentase Alfa': '',
    });

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    worksheet['!cols'] = [
      { wch: 6 },
      { wch: 15 },
      { wch: 30 },
      { wch: 14 },
      { wch: 27 },
      { wch: 18 },
      { wch: 8 },
      { wch: 23 },
      { wch: 8 },
      { wch: 17 },
      { wch: 8 },
      { wch: 17 },
      { wch: 8 },
      { wch: 17 },
    ];
    const workbook = XLSX.utils.book_new();

    XLSX.utils.book_append_sheet(workbook, worksheet, 'Rekap Kehadiran');
    XLSX.writeFile(workbook, `Rekap_Kehadiran_${startDate}_sd_${endDate}.xlsx`);
  };

  const exportToPDF = () => {
    if (studentData.length === 0) {
      alert('Tidak ada data untuk diexport!');
      return;
    }

    const doc = new jsPDF('landscape');
    const classSummary = getAttendanceClassSummary(studentData, totalHariEfektif);
    const formatPercentage = (value: number) => `${value.toFixed(2)}%`;

    doc.setFontSize(16);
    doc.text('Laporan Rekapitulasi Kehadiran Siswa', 14, 15);

    doc.setFontSize(10);
    doc.text(
      `Periode: ${formatDate(startDate)} s/d ${formatDate(endDate)} | Hari sekolah sampai hari ini: ${totalHariEfektif}`,
      14,
      22
    );

    if (selectedClass) {
      const selectedClassName = classes.find((item) => item.id === selectedClass)?.name || '-';
      doc.text(`Kelas: ${selectedClassName}`, 14, 28);
    } else {
      doc.text('Kelas: Semua Kelas', 14, 28);
    }

    const tableData = studentData.map((student, index) => {
      return [
        index + 1,
        student.nis,
        student.name,
        student.className,
        `${student.hadir} (${formatPercentage(
          calculateAttendancePercentage(
            student.hadir,
            totalHariEfektif,
            2
          )
        )})`,
        `${student.sakit} (${formatPercentage(calculateAttendancePercentage(student.sakit, totalHariEfektif, 2))})`,
        `${student.izin} (${formatPercentage(calculateAttendancePercentage(student.izin, totalHariEfektif, 2))})`,
        `${student.alfa} (${formatPercentage(calculateAttendancePercentage(student.alfa, totalHariEfektif, 2))})`,
      ];
    });

    doc.setFontSize(8);
    const reportNote = doc.splitTextToSize(
      `Persentase per siswa = status tercatat ÷ hari efektif × 100%. Persentase kelas = jumlah status tercatat ÷ (hari efektif × jumlah siswa) × 100%. Kesempatan kelas: ${classSummary.effectiveDays} × ${classSummary.totalStudents} = ${classSummary.totalOpportunities}. Hanya absensi yang tercatat yang dihitung.`,
      doc.internal.pageSize.getWidth() - 28
    );
    doc.text(reportNote, 14, 33);

    autoTable(doc, {
      startY: 36 + (reportNote.length - 1) * 4,
      margin: { left: 14, right: 14 },
      head: [[
        'No',
        'NIS/NISN',
        'Nama Siswa',
        'Kelas',
        'Hadir (jumlah / %)',
        'Sakit (jumlah / %)',
        'Izin (jumlah / %)',
        'Alfa (jumlah / %)',
      ]],
      body: tableData,
      theme: 'grid',
      styles: { fontSize: 7, cellPadding: 2 },
      headStyles: { fillColor: [37, 99, 235], halign: 'center' },
      columnStyles: {
        0: { halign: 'center' },
        1: { halign: 'center' },
        4: { halign: 'center' },
        5: { halign: 'center' },
        6: { halign: 'center' },
        7: { halign: 'center' },
      },
    });

    const tableEndY = (doc as any).lastAutoTable.finalY || 37;
    autoTable(doc, {
      startY: tableEndY + 7,
      margin: { left: 14, right: 14 },
      head: [[
        'Ringkasan Kelas',
        'Hadir (jumlah / %)',
        'Sakit',
        'Izin',
        'Alfa',
      ]],
      body: [[
        `${classSummary.totalStudents} siswa · ${classSummary.totalOpportunities} kesempatan hadir`,
        `${classSummary.hadir} (${formatPercentage(calculateAttendancePercentage(classSummary.hadir, classSummary.totalOpportunities, 2))})`,
        `${classSummary.sakit} (${formatPercentage(calculateAttendancePercentage(classSummary.sakit, classSummary.totalOpportunities, 2))})`,
        `${classSummary.izin} (${formatPercentage(calculateAttendancePercentage(classSummary.izin, classSummary.totalOpportunities, 2))})`,
        `${classSummary.alfa} (${formatPercentage(calculateAttendancePercentage(classSummary.alfa, classSummary.totalOpportunities, 2))})`,
      ]],
      theme: 'grid',
      styles: { fontSize: 8, cellPadding: 3, halign: 'center' },
      headStyles: { fillColor: [15, 118, 110], halign: 'center' },
    });

    let finalY = ((doc as any).lastAutoTable.finalY || tableEndY) + 15;
    if (finalY > 165) {
      doc.addPage();
      finalY = 25;
    }

    const todayStr = new Intl.DateTimeFormat('id-ID', {
      day: '2-digit', month: 'long', year: 'numeric',
    }).format(new Date());

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');

    doc.text('Mengetahui,', 30, finalY);
    doc.text('Kepala Sekolah', 30, finalY + 5);
    doc.text('_____________________________', 30, finalY + 25);
    doc.text('NIP.', 30, finalY + 30);

    const rightSideX = 210;
    doc.text(`Nusawangkal, ${todayStr}`, rightSideX, finalY - 5);
    doc.text('Guru Kelas', rightSideX, finalY + 5);
    doc.text('_____________________________', rightSideX, finalY + 25);
    doc.text('NIP.', rightSideX, finalY + 30);

    doc.save(`Rekap_Kehadiran_${startDate}_sd_${endDate}.pdf`);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] px-4 pb-10 pt-6 md:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <section className="dashboard-page-header">
          <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
            <div>
              <div className="dashboard-page-eyebrow">
                <Activity className="h-3.5 w-3.5 text-teal-700" />
                Monitoring Kehadiran
              </div>
              <h1 className="dashboard-page-title">Rekap Kehadiran</h1>
              <p className="dashboard-page-description">
                Hari kerja tanpa absensi ditampilkan terpisah sebagai kehadiran yang diasumsikan.
              </p>
            </div>
            <div className="hidden rounded-2xl bg-teal-50 p-4 text-teal-700 md:block">
              <Users className="h-9 w-9" />
            </div>
          </div>
        </section>

        <Card className="rounded-[28px] border-0 bg-white shadow-[0_8px_30px_rgba(15,23,42,0.07)]">
          <CardContent className="p-5 md:p-6">
            <div className="grid grid-cols-1 items-end gap-5 md:grid-cols-4">
              <div>
                <label className="mb-2 block text-sm font-semibold text-slate-700">Tanggal Mulai</label>
                <div className="relative">
                  <Input
                    type="date"
                    value={startDate}
                    onChange={(event) => setStartDate(event.target.value)}
                    className="h-11 rounded-2xl border-slate-200 bg-slate-50 pl-10"
                  />
                  <Calendar className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                </div>
              </div>
              <div>
                <label className="mb-2 block text-sm font-semibold text-slate-700">Tanggal Selesai</label>
                <div className="relative">
                  <Input
                    type="date"
                    value={endDate}
                    onChange={(event) => setEndDate(event.target.value)}
                    className="h-11 rounded-2xl border-slate-200 bg-slate-50 pl-10"
                  />
                  <Calendar className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                </div>
              </div>
              <div>
                <label className="mb-2 block text-sm font-semibold text-slate-700">Kelas</label>
                <div className="relative">
                  <select
                    disabled={loadingClasses}
                    className="h-11 w-full rounded-2xl border border-slate-200 bg-slate-50 pl-10 pr-3 text-sm outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 disabled:cursor-not-allowed disabled:opacity-60"
                    value={selectedClass}
                    onChange={(event) => setSelectedClass(event.target.value)}
                  >
                    <option value="">{loadingClasses ? 'Memuat kelas...' : 'Semua Kelas'}</option>
                    {classes.map((item) => (
                      <option key={item.id} value={item.id}>{item.name}</option>
                    ))}
                  </select>
                  <BookOpen className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                </div>
              </div>
              <div>
                <Button
                  onClick={handleSearch}
                  disabled={loading || !user}
                  className="h-11 w-full rounded-2xl bg-primary font-bold text-primary-foreground shadow-sm hover:bg-primary/90"
                >
                  {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
                  {loading ? 'Memuat Data...' : 'Tampilkan Data'}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {studentData.length > 0 && (
          <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
            <Card className="rounded-[24px] border-0 bg-white shadow-sm">
              <CardContent className="p-5">
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                  <UserCheck className="h-5 w-5" />
                </div>
                <div className="text-2xl font-bold text-slate-800">{getPieValue('Hadir (tercatat)')}</div>
                <div className="mt-1 text-xs font-bold uppercase tracking-wider text-slate-400">Hadir Tercatat</div>
              </CardContent>
            </Card>
            <Card className="rounded-[24px] border-0 bg-white shadow-sm">
              <CardContent className="p-0">
                <button
                  type="button"
                  onClick={() => setIsMissingAttendanceModalOpen(true)}
                  disabled={loading || missingAttendanceDays.length === 0}
                  aria-haspopup="dialog"
                  aria-label={`Lihat ${missingAttendanceDays.length} tanggal absensi yang belum diisi`}
                  className="w-full rounded-[24px] p-5 text-left transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70"
                >
                  <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-2xl bg-slate-100 text-slate-600">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                  <div className="text-2xl font-bold text-slate-800">{getPieValue('Diasumsikan Hadir')}</div>
                  <div className="mt-1 text-xs font-bold uppercase tracking-wider text-slate-500">Diasumsikan Hadir</div>
                  <div className="mt-2 text-xs text-slate-500">
                    {missingAttendanceDays.length} absensi kelas belum diisi
                  </div>
                </button>
              </CardContent>
            </Card>
            <Card className="rounded-[24px] border-0 bg-white shadow-sm">
              <CardContent className="p-5">
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-50 text-amber-600">
                  <Clock3 className="h-5 w-5" />
                </div>
                <div className="text-2xl font-bold text-slate-800">{getPieValue('Sakit')}</div>
                <div className="mt-1 text-xs font-bold uppercase tracking-wider text-slate-400">Sakit</div>
              </CardContent>
            </Card>
            <Card className="rounded-[24px] border-0 bg-white shadow-sm">
              <CardContent className="p-5">
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
                  <FileText className="h-5 w-5" />
                </div>
                <div className="text-2xl font-bold text-slate-800">{getPieValue('Izin')}</div>
                <div className="mt-1 text-xs font-bold uppercase tracking-wider text-slate-400">Izin</div>
              </CardContent>
            </Card>
            <Card className="rounded-[24px] border-0 bg-white shadow-sm">
              <CardContent className="p-5">
                <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-2xl bg-rose-50 text-rose-600">
                  <UserX className="h-5 w-5" />
                </div>
                <div className="text-2xl font-bold text-slate-800">{getPieValue('Alfa')}</div>
                <div className="mt-1 text-xs font-bold uppercase tracking-wider text-slate-400">Alfa</div>
              </CardContent>
            </Card>
          </div>
        )}

        {studentData.length > 0 && (
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
            <Card className="rounded-[28px] border-0 bg-white shadow-[0_8px_30px_rgba(15,23,42,0.06)]">
              <CardHeader className="pb-2 text-center">
                <CardTitle className="text-sm font-bold text-slate-700">Distribusi Kehadiran</CardTitle>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={pieData} cx="50%" cy="48%" innerRadius={55} outerRadius={78} paddingAngle={4} dataKey="value">
                      {pieData.map((entry, index) => <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />)}
                    </Pie>
                    <RechartsTooltip formatter={(value: any) => [`${value} Data`, 'Jumlah']} />
                    <Legend verticalAlign="bottom" height={36} iconType="circle" />
                  </PieChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card className="rounded-[28px] border-0 bg-white shadow-[0_8px_30px_rgba(15,23,42,0.06)]">
              <CardHeader className="pb-2 text-center">
                <CardTitle className="text-sm font-bold text-slate-700">Tren Kehadiran Harian</CardTitle>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trendData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="tanggal" tick={{ fontSize: 10 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10 }} axisLine={false} tickLine={false} allowDecimals={false} />
                    <RechartsTooltip />
                    <Legend verticalAlign="top" height={36} iconType="circle" wrapperStyle={{ fontSize: '12px' }} />
                    <Line type="monotone" dataKey="Hadir" stroke="#16a34a" strokeWidth={3} dot={{ r: 3 }} activeDot={{ r: 5 }} name="Hadir Tercatat" />
                    <Line type="monotone" dataKey="AsumsiHadir" stroke="#64748b" strokeWidth={2} strokeDasharray="5 5" dot={{ r: 2 }} name="Diasumsikan Hadir" />
                    <Line type="monotone" dataKey="TidakHadir" stroke="#dc2626" strokeWidth={3} dot={{ r: 3 }} activeDot={{ r: 5 }} name="Tidak Hadir" />
                  </LineChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card className="rounded-[28px] border-0 bg-white shadow-[0_8px_30px_rgba(15,23,42,0.06)]">
              <CardHeader className="pb-2 text-center">
                <CardTitle className="text-sm font-bold text-slate-700">Alasan Ketidakhadiran</CardTitle>
              </CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={barData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 12, fontWeight: 'bold' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10 }} axisLine={false} tickLine={false} allowDecimals={false} />
                    <RechartsTooltip cursor={{ fill: '#f1f5f9' }} />
                    <Bar dataKey="Jumlah" fill="#2563eb" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>
        )}

        <Card className="overflow-hidden rounded-[28px] border-0 bg-white shadow-[0_8px_30px_rgba(15,23,42,0.07)]">
          <CardHeader className="flex flex-col gap-4 border-b border-slate-100 bg-slate-50/70 py-5 md:flex-row md:items-center md:justify-between">
            <div>
              <CardTitle className="text-lg text-slate-800">Detail Rekap Kehadiran</CardTitle>
              <p className="mt-1 text-sm text-slate-500">
                <strong className="text-blue-700">{totalHariEfektif} hari sekolah</strong> (Senin–Jumat, di luar hari libur) sampai hari ini.
                Hari tanpa absensi untuk kelas tersebut dihitung sebagai <strong>diasumsikan hadir</strong>, bukan catatan resmi.
              </p>
            </div>
            <div className="flex gap-2">
              <Button onClick={exportToExcel} variant="outline" size="sm" className="rounded-full border-teal-200 text-teal-800 hover:bg-teal-50 hover:text-teal-900">
                <Download className="mr-2 h-4 w-4" /> Excel
              </Button>
              <Button onClick={exportToPDF} variant="outline" size="sm" className="rounded-full border-teal-200 text-teal-800 hover:bg-teal-50 hover:text-teal-900">
                <FileText className="mr-2 h-4 w-4" /> PDF
              </Button>
            </div>
          </CardHeader>

          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-slate-50/50">
                    <TableHead className="w-28 text-center text-xs font-bold text-slate-500">NIS/NISN</TableHead>
                    <TableHead className="text-xs font-bold text-slate-500">NAMA</TableHead>
                    <TableHead className="text-xs font-bold text-slate-500">KELAS</TableHead>
                    <TableHead className="text-center text-xs font-bold text-slate-500">HADIR TERCATAT</TableHead>
                    <TableHead className="text-center text-xs font-bold text-slate-500">DIASUMSIKAN HADIR</TableHead>
                    <TableHead className="text-center text-xs font-bold text-slate-500">SAKIT</TableHead>
                    <TableHead className="text-center text-xs font-bold text-slate-500">IZIN</TableHead>
                    <TableHead className="text-center text-xs font-bold text-slate-500">ALFA</TableHead>
                    <TableHead className="text-center text-xs font-bold text-slate-500">HADIR (TERCATAT + ASUMSI)</TableHead>
                    <TableHead className="text-center text-xs font-bold text-slate-500">DETAIL</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {studentData.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={10} className="h-40 text-center text-slate-400">
                        <div className="flex flex-col items-center justify-center">
                          <Users className="mb-3 h-10 w-10 text-slate-200" />
                          <p className="font-semibold text-slate-500">Belum ada data rekap</p>
                          <p className="mt-1 text-sm">Pilih rentang tanggal lalu tekan <b>Tampilkan Data</b>.</p>
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : (
                    studentData.map((student) => {
                      const percentage = totalHariEfektif > 0
                        ? (((student.hadir + student.assumedHadir) / totalHariEfektif) * 100).toFixed(1)
                        : '0.0';

                      return (
                        <TableRow key={student.id} className="transition-colors hover:bg-slate-50/80">
                          <TableCell className="text-center text-sm text-slate-500">{student.nis}</TableCell>
                          <TableCell className="text-sm font-semibold uppercase text-slate-700">{student.name}</TableCell>
                          <TableCell className="text-sm text-slate-600">Kelas {student.className}</TableCell>
                          <TableCell className="text-center font-semibold text-emerald-700">{student.hadir}</TableCell>
                          <TableCell className="text-center font-semibold text-slate-600">{student.assumedHadir}</TableCell>
                          <TableCell className="text-center font-semibold text-amber-700">{student.sakit}</TableCell>
                          <TableCell className="text-center font-semibold text-blue-700">{student.izin}</TableCell>
                          <TableCell className="text-center font-semibold text-rose-700">{student.alfa}</TableCell>
                          <TableCell className="text-center">
                            <span className={`inline-flex items-center justify-center rounded-full px-3 py-1 text-xs font-bold ${Number(percentage) >= 80 ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                              {percentage}%
                            </span>
                          </TableCell>
                          <TableCell className="text-center">
                            <button type="button" onClick={() => openModal(student)} className="rounded-full bg-blue-50 px-4 py-2 text-xs font-bold text-blue-700 transition-colors hover:bg-blue-100">
                              Detail
                            </button>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        {isMissingAttendanceModalOpen && (
          <div
            className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-sm"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) {
                setIsMissingAttendanceModalOpen(false);
              }
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setIsMissingAttendanceModalOpen(false);
            }}
          >
            <section
              role="dialog"
              aria-modal="true"
              aria-labelledby="missing-attendance-title"
              className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-[28px] bg-white shadow-2xl"
            >
              <header className="flex items-start justify-between border-b border-slate-100 bg-slate-50/70 p-5 sm:p-6">
                <div>
                  <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700">
                    <Calendar className="h-3.5 w-3.5" />
                    Tindak Lanjut Absensi
                  </div>
                  <h2 id="missing-attendance-title" className="text-xl font-extrabold tracking-tight text-slate-800">
                    Tanggal yang Belum Diabsen
                  </h2>
                  <p className="mt-1 max-w-prose text-sm leading-5 text-slate-600">
                    Kehadiran pada tanggal berikut hanya asumsi. Pilih Lakukan Absen untuk membuka kelas dan tanggal tersebut.
                  </p>
                </div>
                <button
                  type="button"
                  autoFocus
                  onClick={() => setIsMissingAttendanceModalOpen(false)}
                  aria-label="Tutup daftar tanggal absensi"
                  className="ml-3 rounded-full border border-slate-200 bg-white p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <X className="h-5 w-5" />
                </button>
              </header>

              <div className="flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">
                {missingAttendanceDays.map((day) => (
                  <div
                    key={`${day.classId}::${day.date}`}
                    className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p className="font-bold text-slate-800">{formatDate(day.date)}</p>
                      <p className="mt-1 text-sm text-slate-600">Kelas {day.className}</p>
                    </div>
                    <Link
                      href={`/dashboard/absensi?tanggal=${encodeURIComponent(day.date)}&classId=${encodeURIComponent(day.classId)}`}
                      className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                    >
                      Lakukan Absen
                      <ArrowRight className="h-4 w-4" />
                    </Link>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {isModalOpen && selectedStudent && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm" onMouseDown={(e) => { if (e.target === e.currentTarget) closeModal(); }}>
            <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-[28px] bg-white shadow-2xl">
              <div className="flex items-start justify-between border-b border-slate-100 bg-slate-50/70 p-6">
                <div>
                  <div className="mb-2 inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-700">
                    <UserCheck className="h-3.5 w-3.5" /> Detail Kehadiran
                  </div>
                  <h2 className="text-xl font-extrabold uppercase tracking-tight text-slate-800">{selectedStudent.name}</h2>
                  <p className="mt-1 text-sm font-medium text-slate-500">Kelas {selectedStudent.className} {' · '} {selectedStudent.nis}</p>
                </div>
                <button type="button" onClick={closeModal} className="rounded-full border border-slate-200 bg-white p-2 text-slate-400 shadow-sm transition-colors hover:bg-slate-100 hover:text-slate-700">
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto bg-white p-6">
                <div className="mb-8 grid grid-cols-2 gap-4 md:grid-cols-5">
                  <div className="rounded-2xl border border-emerald-100 bg-emerald-50 p-4 text-center">
                    <div className="text-2xl font-bold text-emerald-600">{selectedStudent.hadir}</div>
                    <div className="mt-1 text-xs font-semibold uppercase text-emerald-700">Hadir Tercatat</div>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 text-center">
                    <div className="text-2xl font-bold text-slate-600">{selectedStudent.assumedHadir}</div>
                    <div className="mt-1 text-xs font-semibold uppercase text-slate-600">Diasumsikan Hadir</div>
                  </div>
                  <div className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-center">
                    <div className="text-2xl font-bold text-amber-600">{selectedStudent.sakit}</div>
                    <div className="mt-1 text-xs font-semibold uppercase text-amber-700">Sakit</div>
                  </div>
                  <div className="rounded-2xl border border-blue-100 bg-blue-50 p-4 text-center">
                    <div className="text-2xl font-bold text-blue-600">{selectedStudent.izin}</div>
                    <div className="mt-1 text-xs font-semibold uppercase text-blue-700">Izin</div>
                  </div>
                  <div className="rounded-2xl border border-rose-100 bg-rose-50 p-4 text-center">
                    <div className="text-2xl font-bold text-rose-600">{selectedStudent.alfa}</div>
                    <div className="mt-1 text-xs font-semibold uppercase text-rose-700">Alfa</div>
                  </div>
                </div>

                <h3 className="mb-4 flex items-center gap-2 font-bold text-slate-800">
                  <Calendar className="h-4 w-4 text-blue-600" /> Daftar Ketidakhadiran
                </h3>

                {selectedStudent.history.length === 0 ? (
                  <div className="rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 p-8 text-center">
                    <div className="mb-3 text-4xl">🌟</div>
                    <p className="font-medium text-slate-600">Luar biasa! Siswa ini tidak pernah tidak hadir pada rentang waktu yang dipilih.</p>
                  </div>
                ) : (
                  <div className="overflow-hidden rounded-2xl border border-slate-200">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-slate-50">
                          <TableHead className="font-semibold text-slate-600">Tanggal</TableHead>
                          <TableHead className="font-semibold text-slate-600">Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {selectedStudent.history.map((record, index) => {
                          const status = normalizeStatus(record.status);
                          return (
                            <TableRow key={`${record.tanggal}-${index}`} className="hover:bg-slate-50/50">
                              <TableCell className="font-medium text-slate-700">{formatDate(record.tanggal)}</TableCell>
                              <TableCell>
                                <span className={`rounded-full px-3 py-1 text-xs font-bold uppercase ${status === 'Sakit' ? 'bg-amber-100 text-amber-800' : status === 'Izin' ? 'bg-blue-100 text-blue-800' : 'bg-rose-100 text-rose-800'}`}>
                                  {status ?? record.status}
                                </span>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}