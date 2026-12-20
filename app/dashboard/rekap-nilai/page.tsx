"use client";

import { deleteDoc, doc, writeBatch } from 'firebase/firestore';
import { useState, useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/lib/firebase';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Download, Loader2, Save } from 'lucide-react';
import { formatTimestamp } from '@/lib/utils';

interface StudentGrade {
  studentId?: string;
  studentName: string;
  mcAnswers?: string[];
  essayScores?: number[];
  totalScore: number;
  finalGrade?: number;
  pas?: number;
  semester?: number;
  manualInput?: boolean;
  manualInputVersion?: number;
  uh?: (number | null)[];
  pts?: number;
  manual_tp_scores?: Array<{ tp_id: string; tp_text: string; score: number }>;
}

interface ManualTP {
  tp_id: string;
  tp_text: string;
  chapter?: string;
}

interface Grade {
  id: string;
  subject: string;
  exam_title: string;
  exam_name: string;
  class_name: string;
  class_id: string;
  grades: StudentGrade[];
  created_at: string;
  is_finalized?: boolean;
  semester?: number;
  uh_number?: number | null;
  exam_category?: 'uh' | 'pts' | 'pas';
  manual_assessment?: boolean;
  manual_tp_mapping?: ManualTP[];
}

interface LearningGoal extends ManualTP {
  id: string;
  subject: string;
  semester: number;
  grade: string;
}

interface ConsolidatedStudentGrade {
  studentName: string;
  studentId?: string;
  uh: number[];
  manualUHIndexes: number[];
  manualUHSourceIds: Record<number, string>;
  rataUH: number;
  pts?: number;
  manualPTS?: boolean;
  manualPTSSourceId?: string;
  pas?: number;
  manualPAS?: boolean;
  manualPASSourceId?: string;
  nilaiRapor: number;
}

type ManualAssessmentType = 'uh' | 'pts' | 'pas';
type ManualScoreField = 'pts' | 'pas' | `uh-${number}`;
type ManualScoreDrafts = Record<string, Partial<Record<ManualScoreField, string>>>;
type ManualTPDrafts = Record<string, Record<string, string>>;

const ITEMS_PER_PAGE = 10;

// Jenis penilaian: pakai batas kata (\b) supaya "Evaluasi"/"Dapat" tidak salah terbaca sebagai PAS
const detectExamType = (g: { exam_name?: string; exam_title?: string; exam_category?: string }): 'uh' | 'pts' | 'pas' => {
  if (g.exam_category === 'uh' || g.exam_category === 'pts' || g.exam_category === 'pas') return g.exam_category;
  const t = `${g.exam_name || ''} ${g.exam_title || ''}`.toLowerCase();
  if (/\b(pas|uas|pat|sas|asat|akhir semester|akhir tahun)\b/.test(t)) return 'pas';
  if (/\b(pts|uts|sts|mid|tengah semester)\b/.test(t)) return 'pts';
  return 'uh';
};

// Nomor UH: utamakan field uh_number, lalu baca dari nama ("UH 3", "Ulangan Harian 3")
const detectUhNumber = (g: { exam_name?: string; uh_number?: number | null }): number | undefined => {
  if (g.uh_number && Number(g.uh_number) > 0) return Number(g.uh_number);
  const m = (g.exam_name || '').match(/\b(?:uh|ulangan harian)\s*[-.]?\s*(\d+)/i);
  return m ? Number(m[1]) : undefined;
};

export default function RekapNilaiPage() {
  const { user } = useAuth();
  const [grades, setGrades] = useState<Grade[]>([]);
  const [loading, setLoading] = useState(false);
  const [subjects, setSubjects] = useState<string[]>([]);
  const [classes, setClasses] = useState<string[]>([]);
  const [selectedSubject, setSelectedSubject] = useState<string>('');
  const [selectedClass, setSelectedClass] = useState<string>('');
  const [viewMode, setViewMode] = useState<'list' | 'consolidated'>('list');
  const [consolidatedGrades, setConsolidatedGrades] = useState<ConsolidatedStudentGrade[]>([]);
  const [sortBy, setSortBy] = useState<'created_at' | 'exam_name'>('created_at');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [selectedSemester, setSelectedSemester] = useState<number | ''>('');

  const [manualEntryMode, setManualEntryMode] = useState(false);
  const [manualDrafts, setManualDrafts] = useState<ManualScoreDrafts>({});
  const [manualTPDrafts, setManualTPDrafts] = useState<ManualTPDrafts>({});
  const [manualAssessmentId, setManualAssessmentId] = useState('');
  const [manualAssessmentName, setManualAssessmentName] = useState('');
  const [manualAssessmentType, setManualAssessmentType] = useState<ManualAssessmentType>('uh');
  const [manualUHNumber, setManualUHNumber] = useState('1');
  const [availableTPs, setAvailableTPs] = useState<LearningGoal[]>([]);
  const [selectedManualTPs, setSelectedManualTPs] = useState<LearningGoal[]>([]);
  const [applySameTPScore, setApplySameTPScore] = useState(true);
  const [manualSaving, setManualSaving] = useState(false);
  const [manualError, setManualError] = useState('');
  const selectedManualAssessment = grades.find(grade =>
    grade.id === manualAssessmentId && grade.manual_assessment
  );

  // Effect 1: Menarik data mentah setiap kali filter berubah
  useEffect(() => {
    if (user) {
      loadMetadata();
      loadGrades();
    }
  }, [user, selectedSubject, selectedClass, sortBy, sortOrder, currentPage, selectedSemester, viewMode]);

  // Effect 2: "ALARM OTOMATIS" merender ulang tabel konsolidasi jika data/filter berubah
  useEffect(() => {
    if (viewMode === 'consolidated') {
      consolidateGradesByStudent();
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grades, viewMode, selectedSemester, selectedSubject, selectedClass]);

  const loadMetadata = async () => {
    if (!user) return;
    try {
      const q = query(collection(db, 'grades'), where('user_id', '==', user.uid));
      const querySnapshot = await getDocs(q);
      
      const subjectSet = new Set<string>();
      const classSet = new Set<string>();
      
      querySnapshot.forEach((doc) => {
        const data = doc.data();
        subjectSet.add(data.subject);
        classSet.add(data.class_name);
      });
      
      setSubjects(Array.from(subjectSet));
      setClasses(Array.from(classSet));
    } catch (error) {
      console.error('Error loading metadata:', error);
    }
  };

  const loadGrades = async () => {
    if (!user) return;
    setLoading(true);
    try {
      const q = query(collection(db, 'grades'), where('user_id', '==', user.uid));
      const querySnapshot = await getDocs(q);
      let gradesData: Grade[] = [];
      
      querySnapshot.forEach((doc) => {
        gradesData.push({ id: doc.id, ...doc.data() } as Grade);
      });

      if (selectedSubject) gradesData = gradesData.filter(g => g.subject === selectedSubject);
      if (selectedClass) gradesData = gradesData.filter(g => g.class_name === selectedClass);
      
      if (selectedSemester) {
        gradesData = gradesData.filter(g => g.semester === selectedSemester || g.grades.some(sg => sg.semester === selectedSemester));
        gradesData = gradesData.map(g => ({
          ...g,
          grades: g.grades.filter(sg => sg.semester === selectedSemester || g.semester === selectedSemester)
        }));
      }

      gradesData.sort((a, b) => {
        let aVal = sortBy === 'created_at' ? new Date(a.created_at).getTime() : a.exam_name.toLowerCase();
        let bVal = sortBy === 'created_at' ? new Date(b.created_at).getTime() : b.exam_name.toLowerCase();
        
        if (sortOrder === 'asc') return aVal > bVal ? 1 : -1;
        return aVal < bVal ? 1 : -1;
      });

      // FIX: tampilan konsolidasi harus memakai SEMUA data, bukan hanya 10 dokumen per halaman
      if (viewMode === 'consolidated') {
        setGrades(gradesData);
        setHasMore(false);
      } else {
        const startIdx = (currentPage - 1) * ITEMS_PER_PAGE;
        const endIdx = startIdx + ITEMS_PER_PAGE;
        setGrades(gradesData.slice(startIdx, endIdx));
        setHasMore(endIdx < gradesData.length);
      }
    } catch (error) {
      console.error('Error loading grades:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteGrade = async (gradeId: string) => {
    if (!window.confirm('Yakin ingin menghapus data nilai ini?')) return;
    setLoading(true);
    try {
      await deleteDoc(doc(db, 'grades', gradeId));
      setGrades((prev) => prev.filter((g) => g.id !== gradeId));
    } catch (error) {
      alert('Gagal menghapus data nilai');
    } finally {
      setLoading(false);
    }
  };

  const handleExportCSV = (grade: Grade) => {
    const csvContent = [
      ['No', 'Nama Siswa', 'Nilai'],
      ...grade.grades.map((g, idx) => [
        (idx + 1).toString(),
        g.studentName,
        g.totalScore.toString(),
      ]),
    ].map((row) => row.join(',')).join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${grade.exam_name}_${grade.class_name}.csv`;
    link.click();
  };

  const consolidateGradesByStudent = () => {
    // Pengaman: Jika filter dikosongkan ("Semua"), bersihkan tabel agar tidak bingung.
    if (!selectedSubject || !selectedClass) {
      setConsolidatedGrades([]);
      return;
    }
    
    const studentMap = new Map<string, {
      studentId?: string;
      uh: number[];
      manualUHIndexes: number[];
      manualUHSourceIds: Record<number, string>;
      pts?: number;
      manualPTS?: boolean;
      manualPTSSourceId?: string;
      pas?: number;
      manualPAS?: boolean;
      manualPASSourceId?: string;
    }>();

    // FIX: urutkan dari yang terlama supaya UH 1 = ulangan paling awal
    const sortedGrades = [...grades].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

    // Tentukan kolom UH per DOKUMEN (bukan per siswa) agar konsisten untuk semua siswa
    const usedSlots = new Set<number>();
    sortedGrades.forEach(g => {
      if (g.manual_assessment) {
        const manualNumber = detectUhNumber(g);
        if (detectExamType(g) === 'uh' && manualNumber) usedSlots.add(manualNumber - 1);
        return;
      }
      if (g.grades.some(studentGrade => studentGrade.manualInput)) return;
      if (detectExamType(g) !== 'uh') return;
      const n = detectUhNumber(g);
      if (n) usedSlots.add(n - 1);
    });
    const slotByDoc = new Map<string, number>();
    let nextFree = 0;
    sortedGrades.forEach(g => {
      if (g.manual_assessment) return;
      if (g.grades.some(studentGrade => studentGrade.manualInput)) return;
      if (detectExamType(g) !== 'uh') return;
      const n = detectUhNumber(g);
      if (n) { slotByDoc.set(g.id, n - 1); return; }
      while (usedSlots.has(nextFree)) nextFree++;
      slotByDoc.set(g.id, nextFree);
      usedSlots.add(nextFree);
    });

    sortedGrades.forEach(grade => {
      const examType = detectExamType(grade);

      grade.grades.forEach(studentGrade => {
        if (selectedSemester && studentGrade.semester && studentGrade.semester !== selectedSemester && grade.semester !== selectedSemester) {
          return;
        }

        const student = studentMap.get(studentGrade.studentName) || {
          uh: [],
          manualUHIndexes: [],
          manualUHSourceIds: {}
        };
        student.studentId = studentGrade.studentId || student.studentId;

        if (grade.manual_assessment) {
          const score = studentGrade.finalGrade !== undefined ? studentGrade.finalGrade : studentGrade.totalScore;
          if (examType === 'pts') {
            if (student.pts === undefined) {
              student.pts = score;
              student.manualPTS = true;
              student.manualPTSSourceId = grade.id;
            }
          } else if (examType === 'pas') {
            if (student.pas === undefined) {
              student.pas = score;
              student.manualPAS = true;
              student.manualPASSourceId = grade.id;
            }
          } else {
            const uhIndex = (grade.uh_number || detectUhNumber(grade) || 1) - 1;
            if (student.uh[uhIndex] === undefined) {
              student.uh[uhIndex] = score;
              student.manualUHIndexes.push(uhIndex);
              student.manualUHSourceIds[uhIndex] = grade.id;
            }
          }
          studentMap.set(studentGrade.studentName, student);
          return;
        }

        if (studentGrade.manualInput) {
          studentGrade.uh?.forEach((score, index) => {
            if (typeof score === 'number' && student.uh[index] === undefined) {
              student.uh[index] = score;
              student.manualUHIndexes.push(index);
              student.manualUHSourceIds[index] = grade.id;
            }
          });

          if (studentGrade.manualInputVersion === 2) {
            if (typeof studentGrade.pts === 'number' && student.pts === undefined) {
              student.pts = studentGrade.pts;
              student.manualPTS = true;
              student.manualPTSSourceId = grade.id;
            }
            if (typeof studentGrade.pas === 'number' && student.pas === undefined) {
              student.pas = studentGrade.pas;
              student.manualPAS = true;
              student.manualPASSourceId = grade.id;
            }
          } else {
            if (typeof studentGrade.pts === 'number' && studentGrade.pts > 0 && student.pts === undefined) {
              student.pts = studentGrade.pts;
              student.manualPTS = true;
              student.manualPTSSourceId = grade.id;
            }
            if (typeof studentGrade.pas === 'number' && studentGrade.pas > 0 && student.pas === undefined) {
              student.pas = studentGrade.pas;
              student.manualPAS = true;
              student.manualPASSourceId = grade.id;
            }
          }

          studentMap.set(studentGrade.studentName, student);
          return;
        }

        const score = studentGrade.finalGrade !== undefined ? studentGrade.finalGrade : studentGrade.totalScore;

        if (examType === 'pas') {
          student.pas = score;
          student.manualPAS = false;
          student.manualPASSourceId = undefined;
        } else if (examType === 'pts') {
          student.pts = score;
          student.manualPTS = false;
          student.manualPTSSourceId = undefined;
        } else {
          if (typeof studentGrade.pas === 'number' && studentGrade.pas > 0) {
            student.pas = studentGrade.pas;
            student.manualPAS = false;
            student.manualPASSourceId = undefined;
          } else {
            // Kolom UH sesuai nomor (sparse array: slot kosong tampil "-")
            const uhIndex = slotByDoc.get(grade.id) ?? student.uh.length;
            student.uh[uhIndex] = score;
            student.manualUHIndexes = student.manualUHIndexes.filter(index => index !== uhIndex);
            delete student.manualUHSourceIds[uhIndex];
          }
        }
        studentMap.set(studentGrade.studentName, student);
      });
    });

    const consolidated: ConsolidatedStudentGrade[] = Array.from(studentMap.entries()).map(([name, data]) => {
      const filledUH = data.uh.filter(v => typeof v === 'number');
      const rataUH = filledUH.length > 0 ? filledUH.reduce((a, b) => a + b, 0) / filledUH.length : 0;
      
      let totalWeight = 0;
      let totalScore = 0;

      if (filledUH.length > 0) { totalScore += rataUH; totalWeight += 1; }
      if (data.pts !== undefined) { totalScore += data.pts; totalWeight += 1; }
      if (data.pas !== undefined) { totalScore += (data.pas / 2); totalWeight += 0.5; }

      const nilaiRapor = totalWeight > 0 ? (totalScore / totalWeight) : 0;

      return {
        studentName: name,
        studentId: data.studentId,
        uh: data.uh,
        manualUHIndexes: data.manualUHIndexes,
        manualUHSourceIds: data.manualUHSourceIds,
        rataUH: Math.round(rataUH * 100) / 100,
        pts: data.pts,
        manualPTS: data.manualPTS,
        manualPTSSourceId: data.manualPTSSourceId,
        pas: data.pas,
        manualPAS: data.manualPAS,
        manualPASSourceId: data.manualPASSourceId,
        nilaiRapor: Math.round(nilaiRapor * 100) / 100
      };
    });

    consolidated.sort((a, b) => a.studentName.localeCompare(b.studentName));
    setConsolidatedGrades(consolidated);
  };

  const calculateStats = (gradeData: Grade) => {
    const scores = gradeData.grades.map((g) => g.finalGrade !== undefined ? g.finalGrade : g.totalScore);
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    return { avg: avg.toFixed(2), max: Math.max(...scores), min: Math.min(...scores) };
  };

  const handleViewConsolidated = () => {
    if (!selectedSubject || !selectedClass) {
      alert('Pilih Mata Pelajaran dan Kelas terlebih dahulu');
      return;
    }
    // Cukup ubah state view mode, useEffect akan otomatis memanggil konsolidator
    setViewMode('consolidated');
  };

  const exportConsolidatedToExcel = () => {
    const maxUH = Math.max(...consolidatedGrades.map(g => g.uh.length), 5);
    const headers = ['No', 'Nama Siswa'];
    for (let i = 1; i <= maxUH; i++) headers.push(`UH ${i}`);
    headers.push('Rata-rata UH', 'PTS/STS', 'PAS/ASAT', 'Nilai Rapor');

    const rows = consolidatedGrades.map((grade, idx) => {
      const row = [idx + 1, grade.studentName];
      for (let i = 0; i < maxUH; i++) row.push(grade.uh[i] !== undefined ? grade.uh[i] : '');
      row.push(grade.rataUH, grade.pts ?? '', grade.pas ?? '', grade.nilaiRapor);
      return row;
    });

    const csvContent = [headers, ...rows].map(row => row.join(',')).join('\n');
    const blob = new Blob(['\ufeff' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `Daftar_Nilai_${selectedSubject}_${selectedClass}.csv`;
    link.click();
  };

  const updateManualDraft = (studentName: string, field: ManualScoreField, value: string) => {
    setManualError('');
    setManualDrafts(current => ({
      ...current,
      [studentName]: {
        ...current[studentName],
        [field]: value
      }
    }));
  };

  const startManualEntry = async () => {
    setManualError('');
    setManualDrafts({});
    setManualTPDrafts({});
    setManualAssessmentId('');
    setSelectedManualTPs([]);
    setManualAssessmentName('');
    setManualAssessmentType('uh');
    setManualUHNumber('1');
    setApplySameTPScore(true);
    setManualEntryMode(true);
    if (!user || !selectedSubject || !selectedSemester) return;

    try {
      const goalsSnapshot = await getDocs(query(
        collection(db, 'learning_goals'),
        where('user_id', '==', user.uid)
      ));
      const goals = goalsSnapshot.docs
        .map(snapshot => {
          const data = snapshot.data();
          return {
            id: snapshot.id,
            tp_id: snapshot.id,
            tp_text: typeof data.tp === 'string' ? data.tp : '',
            chapter: typeof data.chapter === 'string' ? data.chapter : '',
            subject: typeof data.subject === 'string' ? data.subject : '',
            semester: Number(data.semester),
            grade: typeof data.grade === 'string' ? data.grade : ''
          };
        })
        .filter(goal => goal.subject === selectedSubject && goal.semester === selectedSemester && goal.tp_text);
      setAvailableTPs(goals);
    } catch (error) {
      setManualError(error instanceof Error ? error.message : 'Gagal memuat daftar TP.');
    }
  };

  const updateManualTPDraft = (studentName: string, tpId: string, value: string) => {
    setManualError('');
    setManualTPDrafts(current => ({
      ...current,
      [studentName]: {
        ...current[studentName],
        [tpId]: value
      }
    }));
  };

  const updateAllManualTPDrafts = (studentName: string, value: string) => {
    setManualError('');
    setManualTPDrafts(current => ({
      ...current,
      [studentName]: {
        ...current[studentName],
        ...Object.fromEntries(selectedManualTPs.map(tp => [tp.tp_id, value]))
      }
    }));
  };

  const cancelManualEntry = () => {
    setManualEntryMode(false);
    setManualDrafts({});
    setManualTPDrafts({});
    setManualAssessmentId('');
    setSelectedManualTPs([]);
    setManualError('');
  };

  const saveManualGrades = async () => {
    setManualError('');
    if (!selectedSubject || !selectedClass || !selectedSemester) {
      setManualError('Pilih mata pelajaran, kelas, dan semester terlebih dahulu.');
      return;
    }

    const scoresToSave: Array<{ studentName: string; field: ManualScoreField; score: number }> = [];
    for (const [studentName, fields] of Object.entries(manualDrafts)) {
      for (const [field, rawValue] of Object.entries(fields)) {
        if (rawValue === undefined || rawValue.trim() === '') continue;
        const score = Number(rawValue);
        if (!Number.isFinite(score) || score < 0 || score > 100) {
          setManualError(`Nilai ${studentName} harus berupa angka antara 0 sampai 100.`);
          return;
        }
        scoresToSave.push({ studentName, field: field as ManualScoreField, score });
      }
    }

    const tpScoresToSave: Array<{ studentName: string; tpId: string; score: number }> = [];
    for (const [studentName, fields] of Object.entries(manualTPDrafts)) {
      for (const [tpId, rawValue] of Object.entries(fields)) {
        if (rawValue.trim() === '') continue;
        const score = Number(rawValue);
        if (!Number.isFinite(score) || score < 0 || score > 100) {
          setManualError(`Nilai TP untuk ${studentName} harus berupa angka antara 0 sampai 100.`);
          return;
        }
        tpScoresToSave.push({ studentName, tpId, score });
      }
    }

    if (manualAssessmentType === 'uh' &&
      (!Number.isInteger(Number(manualUHNumber)) || Number(manualUHNumber) < 1 || Number(manualUHNumber) > 20)) {
      setManualError('Pilih nomor Ulangan Harian yang valid.');
      return;
    }

    const targetField: ManualScoreField = manualAssessmentType === 'uh'
      ? `uh-${Number(manualUHNumber) - 1}`
      : manualAssessmentType;
    const newAssessmentScores = scoresToSave.filter(({ studentName, field }) => {
      const student = consolidatedGrades.find(item => item.studentName === studentName);
      if (!student || field !== targetField) return false;
      if (field === 'pts') return !student.manualPTS && student.pts === undefined;
      if (field === 'pas') return !student.manualPAS && student.pas === undefined;
      const index = Number(field.slice(3));
      return student.uh[index] === undefined;
    });

    if (scoresToSave.length === 0 && tpScoresToSave.length === 0) {
      setManualError('Isi setidaknya satu kolom nilai sebelum menyimpan.');
      return;
    }
    if (newAssessmentScores.length > 0 && !manualAssessmentId && !manualAssessmentName.trim()) {
      setManualError('Isi nama ulangan untuk nilai yang baru ditambahkan.');
      return;
    }
    if (tpScoresToSave.some(item =>
      !newAssessmentScores.some(score => score.studentName === item.studentName) &&
      !selectedManualAssessment?.grades.some(row => row.studentName === item.studentName)
    )) {
      setManualError('Isi nilai ulangan utama untuk setiap siswa yang memiliki nilai TP.');
      return;
    }

    setManualSaving(true);
    try {
      if (!user) throw new Error('Sesi habis, silakan login ulang.');

      const batch = writeBatch(db);
      const docsToUpdate = new Map<string, { grade: Grade; students: StudentGrade[] }>();
      const newAssessmentRows = new Map<string, StudentGrade>();
      scoresToSave.forEach(({ studentName, field, score }) => {
        const consolidatedStudent = consolidatedGrades.find(item => item.studentName === studentName);
        if (!consolidatedStudent) throw new Error(`Data siswa ${studentName} tidak ditemukan.`);
        const sourceId = field === 'pts'
          ? consolidatedStudent.manualPTSSourceId
          : field === 'pas'
            ? consolidatedStudent.manualPASSourceId
            : consolidatedStudent.manualUHSourceIds[Number(field.slice(3))];

        if (!sourceId) {
          if (field !== targetField) {
            throw new Error(`Nilai ${studentName} tidak berasal dari input manual dan tidak dapat diubah di sini.`);
          }
          if (manualAssessmentId) {
            const existingAssessment = selectedManualAssessment;
            if (!existingAssessment) throw new Error('Asesmen manual yang dipilih tidak ditemukan. Muat ulang tabel.');
            if (!docsToUpdate.has(existingAssessment.id)) {
              docsToUpdate.set(existingAssessment.id, {
                grade: existingAssessment,
                students: [...existingAssessment.grades]
              });
            }
            const document = docsToUpdate.get(existingAssessment.id)!;
            let rowIndex = document.students.findIndex(item =>
              item.studentName === studentName &&
              (item.semester === undefined || item.semester === selectedSemester)
            );
            if (rowIndex < 0) {
              document.students.push({
                studentId: consolidatedStudent.studentId || studentName,
                studentName,
                mcAnswers: [],
                essayScores: [],
                totalScore: score,
                finalGrade: score,
                manualInput: true,
                manualInputVersion: 2,
                semester: selectedSemester,
                uh: []
              });
              rowIndex = document.students.length - 1;
            }
            const row = { ...document.students[rowIndex], uh: [...(document.students[rowIndex].uh || [])] };
            if (field === 'pts' || field === 'pas') row[field] = score;
            else {
              const index = Number(field.slice(3));
              while (row.uh!.length <= index) row.uh!.push(null);
              row.uh![index] = score;
            }
            row.totalScore = score;
            row.finalGrade = score;
            document.students[rowIndex] = row;
            return;
          }
          const row = newAssessmentRows.get(studentName) || {
            studentId: consolidatedStudent.studentId || studentName,
            studentName,
            mcAnswers: [],
            essayScores: [],
            totalScore: score,
            finalGrade: score,
            manualInput: true,
            manualInputVersion: 2,
            semester: selectedSemester,
            uh: []
          } as StudentGrade;
          if (field === 'pts' || field === 'pas') {
            row[field] = score;
          } else {
            const index = Number(field.slice(3));
            while ((row.uh || []).length <= index) row.uh!.push(null);
            row.uh![index] = score;
          }
          row.totalScore = score;
          row.finalGrade = score;
          newAssessmentRows.set(studentName, row);
          return;
        }

        const sourceGrade = grades.find(item => item.id === sourceId);
        if (!sourceGrade) throw new Error(`Data manual untuk ${studentName} tidak ditemukan. Muat ulang tabel.`);
        if (!docsToUpdate.has(sourceId)) {
          docsToUpdate.set(sourceId, { grade: sourceGrade, students: [...sourceGrade.grades] });
        }
        const document = docsToUpdate.get(sourceId)!;
        const rowIndex = document.students.findIndex(item =>
          item.studentName === studentName && (item.semester === undefined || item.semester === selectedSemester)
        );
        if (rowIndex < 0) throw new Error(`Baris nilai manual untuk ${studentName} tidak ditemukan.`);
        const row = { ...document.students[rowIndex], uh: [...(document.students[rowIndex].uh || [])] };
        if (field === 'pts' || field === 'pas') {
          row[field] = score;
        } else {
          const index = Number(field.slice(3));
          while (row.uh!.length <= index) row.uh!.push(null);
          row.uh![index] = score;
        }
        const uhScores = (row.uh || []).filter((value): value is number => typeof value === 'number');
        const averageUH = uhScores.length ? uhScores.reduce((total, value) => total + value, 0) / uhScores.length : 0;
        const weight = (uhScores.length ? 1 : 0) + (row.pts !== undefined ? 1 : 0) + (row.pas !== undefined ? 0.5 : 0);
        const total = (uhScores.length ? averageUH : 0) + (row.pts || 0) + (row.pas !== undefined ? row.pas / 2 : 0);
        row.finalGrade = weight ? Math.round((total / weight) * 100) / 100 : 0;
        row.totalScore = row.finalGrade;
        document.students[rowIndex] = row;
      });

      for (const [studentName, tpId, score] of tpScoresToSave.map(item => [item.studentName, item.tpId, item.score] as const)) {
        const tp = selectedManualTPs.find(item => item.tp_id === tpId);
        if (!tp) throw new Error('Pilih TP yang sesuai sebelum mengisi skornya.');
        if (manualAssessmentId) {
          const existingAssessment = selectedManualAssessment;
          if (!existingAssessment) throw new Error('Asesmen manual yang dipilih tidak ditemukan. Muat ulang tabel.');
          if (!docsToUpdate.has(existingAssessment.id)) {
            docsToUpdate.set(existingAssessment.id, {
              grade: existingAssessment,
              students: [...existingAssessment.grades]
            });
          }
          const document = docsToUpdate.get(existingAssessment.id)!;
          const rowIndex = document.students.findIndex(item => item.studentName === studentName);
          if (rowIndex < 0) throw new Error(`Nilai utama ${studentName} belum tersimpan pada asesmen ini.`);
          const row = { ...document.students[rowIndex] };
          row.manual_tp_scores = [
            ...(row.manual_tp_scores || []).filter(item => item.tp_id !== tpId),
            { tp_id: tpId, tp_text: tp.tp_text, score }
          ];
          document.students[rowIndex] = row;
        } else {
          const row = newAssessmentRows.get(studentName);
          if (!row) throw new Error(`Nilai utama ${studentName} belum diisi.`);
          row.manual_tp_scores = [
            ...(row.manual_tp_scores || []).filter(item => item.tp_id !== tpId),
            { tp_id: tpId, tp_text: tp.tp_text, score }
          ];
        }
      }

      docsToUpdate.forEach(({ students }, id) => {
        batch.update(doc(db, 'grades', id), { grades: students, updated_at: new Date().toISOString() });
      });

      if (newAssessmentRows.size > 0) {
        const duplicate = grades.some(grade =>
          grade.manual_assessment &&
          grade.exam_name.trim().toLowerCase() === manualAssessmentName.trim().toLowerCase() &&
          grade.subject === selectedSubject &&
          grade.class_name === selectedClass &&
          grade.semester === selectedSemester
        );
        if (duplicate) throw new Error('Nama asesmen ini sudah digunakan pada kelas dan semester tersebut.');
        const newDocument = doc(collection(db, 'grades'));
        const classRecord = grades.find(grade => grade.class_name === selectedClass);
        batch.set(newDocument, {
          user_id: user.uid,
          subject: selectedSubject,
          class_name: selectedClass,
          class_id: classRecord?.class_id || '',
          exam_name: manualAssessmentName.trim(),
          exam_title: manualAssessmentName.trim(),
          exam_category: manualAssessmentType,
          uh_number: manualAssessmentType === 'uh' ? Number(manualUHNumber) : null,
          manual_assessment: true,
          manual_tp_mapping: selectedManualTPs.map(({ tp_id, tp_text }) => ({ tp_id, tp_text })),
          grades: Array.from(newAssessmentRows.values()),
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          is_finalized: false,
          semester: selectedSemester
        });
      }
      await batch.commit();

      cancelManualEntry();
      await loadGrades();
    } catch (error) {
      setManualError(error instanceof Error ? error.message : 'Gagal menyimpan nilai manual.');
    } finally {
      setManualSaving(false);
    }
  };

  const hasManualDrafts = Object.values(manualDrafts).some(fields =>
    Object.values(fields).some(value => value !== undefined && value.trim() !== '')
  ) || Object.values(manualTPDrafts).some(fields =>
    Object.values(fields).some(value => value.trim() !== '')
  );
  const renderManualScoreInput = (
    studentName: string,
    field: ManualScoreField,
    label: string,
    currentValue?: number
  ) => (
    <input
      type="number"
      min="0"
      max="100"
      step="0.01"
      inputMode="decimal"
      aria-label={`${studentName}, ${label}`}
      data-manual-grade-input="true"
      className="mx-auto w-20 rounded-md border border-emerald-300 px-1.5 py-1 text-center text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200"
      placeholder="-"
      value={manualDrafts[studentName]?.[field] ?? (currentValue === undefined ? '' : String(currentValue))}
      onChange={event => updateManualDraft(studentName, field, event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('[data-manual-grade-input="true"]'));
          const nextInput = inputs[inputs.indexOf(event.currentTarget) + 1];
          if (nextInput) nextInput.focus();
          else document.getElementById('save-manual-grades')?.focus();
        }
      }}
    />
  );

  return (
    <div>
      <div className="dashboard-page-header mb-8">
        <h1 className="dashboard-page-title">Rekap Nilai</h1>
        <p className="dashboard-page-description">Lihat rekapitulasi nilai siswa</p>
      </div>

      <Card className="mb-6">
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>Filter & Sorting</CardTitle>
            {selectedSubject && selectedClass && (
              <div className="flex gap-2">
                <Button variant={viewMode === 'list' ? 'default' : 'outline'} onClick={() => setViewMode('list')} size="sm" disabled={manualEntryMode}>
                  Daftar Nilai Mentah
                </Button>
                <Button variant={viewMode === 'consolidated' ? 'default' : 'outline'} onClick={handleViewConsolidated} size="sm" className="bg-primary text-primary-foreground hover:bg-primary/90 border-0" disabled={manualEntryMode}>
                  Tabel Kurikulum Merdeka
                </Button>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
            <div>
              <label className="block text-sm font-medium mb-2">Mata Pelajaran</label>
              <select className="w-full p-2 border rounded-md" value={selectedSubject} disabled={manualEntryMode} onChange={(e) => { setSelectedSubject(e.target.value); setCurrentPage(1); }}>
                <option value="">Semua</option>
                {subjects.map((subject) => <option key={subject} value={subject}>{subject}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-2">Kelas</label>
              <select className="w-full p-2 border rounded-md" value={selectedClass} disabled={manualEntryMode} onChange={(e) => { setSelectedClass(e.target.value); setCurrentPage(1); }}>
                <option value="">Semua</option>
                {classes.map((cls) => <option key={cls} value={cls}>{cls}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-2">Semester</label>
              <select className="w-full p-2 border rounded-md" value={selectedSemester} disabled={manualEntryMode} onChange={(e) => { setSelectedSemester(e.target.value ? Number(e.target.value) : ''); setCurrentPage(1); }}>
                <option value="">Semua</option>
                <option value="1">Semester 1</option>
                <option value="2">Semester 2</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-2">Urutkan Berdasarkan</label>
              <select className="w-full p-2 border rounded-md" value={sortBy} disabled={manualEntryMode} onChange={(e) => { setSortBy(e.target.value as 'created_at' | 'exam_name'); setCurrentPage(1); }}>
                <option value="created_at">Tanggal</option>
                <option value="exam_name">Nama Ujian</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-2">Urutan</label>
              <select className="w-full p-2 border rounded-md" value={sortOrder} disabled={manualEntryMode} onChange={(e) => { setSortOrder(e.target.value as 'asc' | 'desc'); setCurrentPage(1); }}>
                <option value="desc">Terbaru</option>
                <option value="asc">Terlama</option>
              </select>
            </div>
          </div>
        </CardContent>
      </Card>

      {viewMode === 'consolidated' && consolidatedGrades.length > 0 && (
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Daftar Nilai Siswa - Kurikulum Merdeka</CardTitle>
                <CardDescription>{selectedSubject} - Kelas {selectedClass}</CardDescription>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {manualEntryMode ? (
                  <>
                    <Button onClick={cancelManualEntry} variant="outline" size="sm" disabled={manualSaving}>
                      Batal
                    </Button>
                    <Button id="save-manual-grades" onClick={saveManualGrades} size="sm" disabled={!hasManualDrafts || manualSaving}>
                      {manualSaving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                      {manualSaving ? 'Menyimpan...' : 'Simpan Nilai'}
                    </Button>
                  </>
                ) : (
                  <>
                    <div className="flex flex-col items-end">
                      <Button
                        onClick={startManualEntry}
                        variant="default"
                        size="sm"
                        className="bg-green-600 text-white hover:bg-green-700"
                        disabled={!selectedSemester || loading}
                      >
                        + Input Manual Nilai
                      </Button>
                      {!selectedSemester && <span className="mt-1 text-xs text-gray-500">Pilih semester untuk mengisi nilai.</span>}
                    </div>
                    <Button onClick={exportConsolidatedToExcel} variant="outline" size="sm">
                      <Download className="w-4 h-4 mr-2" />
                      Export Excel (CSV)
                    </Button>
                  </>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent>
            {manualError && <p role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{manualError}</p>}
            {manualEntryMode && (
              <div className="mb-4 space-y-4 rounded-md border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                <p>Nilai manual yang sudah tersimpan dapat diperbaiki langsung. Nilai dari koreksi digital tetap terkunci.</p>
                <label className="block">
                  <span className="mb-1 block font-medium">Edit asesmen manual tersimpan (opsional)</span>
                  <select
                    className="w-full rounded-md border border-emerald-300 bg-white px-3 py-2"
                    value={manualAssessmentId}
                    onChange={event => {
                      const assessment = grades.find(grade => grade.id === event.target.value && grade.manual_assessment);
                      setManualAssessmentId(assessment?.id || '');
                      setManualDrafts({});
                      setManualTPDrafts({});
                      if (!assessment) {
                        setSelectedManualTPs([]);
                        setApplySameTPScore(true);
                        setManualAssessmentName('');
                        setManualAssessmentType('uh');
                        setManualUHNumber('1');
                        return;
                      }
                      const mapping = assessment.manual_tp_mapping || [];
                      setApplySameTPScore(false);
                      setSelectedManualTPs(mapping.map(tp => availableTPs.find(item => item.tp_id === tp.tp_id) || {
                        id: tp.tp_id,
                        tp_id: tp.tp_id,
                        tp_text: tp.tp_text,
                        chapter: '',
                        subject: assessment.subject,
                        semester: Number(selectedSemester),
                        grade: ''
                      }));
                      setManualTPDrafts(Object.fromEntries(assessment.grades.map(student => [
                        student.studentName,
                        Object.fromEntries((student.manual_tp_scores || []).map(tp => [tp.tp_id, String(tp.score)]))
                      ])));
                      setManualAssessmentName(assessment.exam_name);
                      setManualAssessmentType(assessment.exam_category || detectExamType(assessment));
                      setManualUHNumber(String(assessment.uh_number || 1));
                    }}
                  >
                    <option value="">Buat asesmen baru</option>
                    {grades.filter(grade => grade.manual_assessment).map(grade => (
                      <option key={grade.id} value={grade.id}>
                        {grade.exam_name} ({grade.exam_category?.toUpperCase() || 'UH'})
                      </option>
                    ))}
                  </select>
                </label>
                <div className="grid gap-3 md:grid-cols-3">
                  <label className="block">
                    <span className="mb-1 block font-medium">{manualAssessmentId ? 'Nama asesmen' : 'Nama ulangan baru'}</span>
                    <input
                      className="w-full rounded-md border border-emerald-300 bg-white px-3 py-2"
                      value={manualAssessmentName}
                      onChange={event => setManualAssessmentName(event.target.value)}
                      placeholder="Contoh: Ulangan Bab 2"
                      disabled={Boolean(manualAssessmentId)}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block font-medium">Jenis nilai baru</span>
                    <select
                      className="w-full rounded-md border border-emerald-300 bg-white px-3 py-2"
                      value={manualAssessmentType}
                      onChange={event => setManualAssessmentType(event.target.value as ManualAssessmentType)}
                      disabled={Boolean(manualAssessmentId)}
                    >
                      <option value="uh">Ulangan Harian</option>
                      <option value="pts">PTS/STS</option>
                      <option value="pas">PAS/ASAT</option>
                    </select>
                  </label>
                  {manualAssessmentType === 'uh' && (
                    <label className="block">
                      <span className="mb-1 block font-medium">Nomor UH baru</span>
                      <select
                        className="w-full rounded-md border border-emerald-300 bg-white px-3 py-2"
                        value={manualUHNumber}
                        onChange={event => setManualUHNumber(event.target.value)}
                        disabled={Boolean(manualAssessmentId)}
                      >
                        {Array.from({ length: 20 }, (_, index) => (
                          <option key={index + 1} value={index + 1}>UH {index + 1}</option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>
                {availableTPs.length > 0 && (
                  <fieldset>
                    <legend className="mb-2 font-medium">TP yang dinilai pada ulangan baru</legend>
                    <div className="flex flex-wrap gap-x-4 gap-y-2">
                      {availableTPs.map(tp => (
                        <label key={tp.tp_id} className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            checked={selectedManualTPs.some(selected => selected.tp_id === tp.tp_id)}
                            disabled={Boolean(manualAssessmentId)}
                            onChange={event => setSelectedManualTPs(current => event.target.checked
                              ? [...current, tp]
                              : current.filter(selected => selected.tp_id !== tp.tp_id))}
                          />
                          <span>{tp.chapter ? `${tp.chapter}: ` : ''}{tp.tp_text}</span>
                        </label>
                      ))}
                    </div>
                    {selectedManualTPs.length > 0 && (
                      <div className="mt-3 border-t border-emerald-200 pt-3">
                        <label className="flex items-start gap-2 font-medium">
                          <input
                            type="checkbox"
                            checked={applySameTPScore}
                            onChange={event => setApplySameTPScore(event.target.checked)}
                          />
                          <span>Terapkan nilai ini ke semua TP terpilih</span>
                        </label>
                        {applySameTPScore && (
                          <p className="mt-1 text-xs text-emerald-800">
                            Masukkan satu nilai per siswa. Nilai tersebut akan digunakan untuk setiap TP yang dicentang; nilai UH tetap dihitung satu kali di rapor.
                          </p>
                        )}
                      </div>
                    )}
                  </fieldset>
                )}
              </div>
            )}
            <div className="mb-4 p-4 bg-blue-50 border border-blue-200 rounded-lg">
              <h4 className="font-semibold text-blue-900 mb-2">Rumus Perhitungan Otomatis:</h4>
              <div className="space-y-1 text-sm text-blue-800">
                <p><strong>Nilai Rapor (NA):</strong> Dihitung rata-rata secara proporsional berdasarkan ujian yang <span className="font-bold underline">sudah dilaksanakan</span> saja.</p>
                <p className="text-xs mt-2 text-blue-700 bg-blue-100/50 inline-block px-2 py-1 rounded">Bobot Sistem: Formatif/UH (1.0) + Sumatif Tengah/STS (1.0) + Sumatif Akhir/ASAT (0.5)</p>
              </div>
            </div>

            <div className="overflow-x-auto border rounded-lg">
              <Table>
                <TableHeader>
                  <TableRow className="bg-gradient-to-r from-blue-600 to-indigo-600">
                    <TableHead className="text-white font-bold text-center border-r border-blue-400">No</TableHead>
                    <TableHead className="text-white font-bold border-r border-blue-400 min-w-[200px]">Nama Siswa</TableHead>
                    {manualEntryMode && selectedManualTPs.length > 0 && (
                      applySameTPScore ? (
                        <TableHead className="min-w-[170px] text-center font-bold text-white border-r border-blue-400 bg-teal-700">
                          Nilai untuk semua TP terpilih
                        </TableHead>
                      ) : selectedManualTPs.map(tp => (
                        <TableHead key={tp.tp_id} className="min-w-[150px] text-center font-bold text-white border-r border-blue-400 bg-teal-700">
                          TP: {tp.tp_text}
                        </TableHead>
                      ))
                    )}
                    {(() => {
                      const maxUH = Math.max(...consolidatedGrades.map(g => g.uh.length), 5);
                      return Array.from({ length: maxUH }, (_, i) => (
                        <TableHead key={`uh-${i}`} className="text-white font-bold text-center border-r border-blue-400 bg-green-600">
                          UH {i + 1}
                        </TableHead>
                      ));
                    })()}
                    <TableHead className="text-white font-bold text-center border-r border-blue-400 bg-yellow-600">Rata UH</TableHead>
                    <TableHead className="text-white font-bold text-center border-r border-blue-400 bg-purple-600">PTS/STS</TableHead>
                    <TableHead className="text-white font-bold text-center border-r border-blue-400 bg-orange-600">PAS/ASAT</TableHead>
                    <TableHead className="text-white font-bold text-center bg-red-600">Nilai Rapor</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {consolidatedGrades.map((student, idx) => {
                    const maxUH = Math.max(...consolidatedGrades.map(g => g.uh.length), 5);
                    return (
                      <TableRow key={idx} className="hover:bg-gray-50">
                        <TableCell className="text-center font-medium border-r">{idx + 1}</TableCell>
                        <TableCell className="font-medium border-r">{student.studentName}</TableCell>
                        {manualEntryMode && selectedManualTPs.length > 0 && (
                          applySameTPScore ? (
                            <TableCell className="text-center border-r">
                              <input
                                type="number"
                                min="0"
                                max="100"
                                step="0.01"
                                inputMode="decimal"
                                aria-label={`${student.studentName}, nilai untuk semua TP terpilih`}
                                className="mx-auto w-20 rounded-md border border-emerald-300 px-1.5 py-1 text-center text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200"
                                placeholder="-"
                                value={(() => {
                                  const values = selectedManualTPs.map(tp => manualTPDrafts[student.studentName]?.[tp.tp_id]);
                                  return values.length > 0 && values.every(value => value !== undefined && value === values[0])
                                    ? values[0]
                                    : '';
                                })()}
                                onChange={event => updateAllManualTPDrafts(student.studentName, event.target.value)}
                              />
                            </TableCell>
                          ) : selectedManualTPs.map(tp => (
                            <TableCell key={tp.tp_id} className="text-center border-r">
                              <input
                                type="number"
                                min="0"
                                max="100"
                                step="0.01"
                                inputMode="decimal"
                                aria-label={`${student.studentName}, TP ${tp.tp_text}`}
                                className="mx-auto w-20 rounded-md border border-emerald-300 px-1.5 py-1 text-center text-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200"
                                placeholder="-"
                                value={manualTPDrafts[student.studentName]?.[tp.tp_id] ?? ''}
                                onChange={event => updateManualTPDraft(student.studentName, tp.tp_id, event.target.value)}
                              />
                            </TableCell>
                          ))
                        )}
                        {Array.from({ length: maxUH }, (_, i) => (
                          <TableCell key={`uh-${i}`} className="text-center border-r">
                            {manualEntryMode && (
                              student.manualUHIndexes.includes(i) ||
                              (manualAssessmentType === 'uh' && Number(manualUHNumber) === i + 1 && student.uh[i] === undefined)
                            ) ? (
                              renderManualScoreInput(student.studentName, `uh-${i}`, `UH ${i + 1}`, student.uh[i])
                            ) : student.uh[i] !== undefined ? (
                              <span className={student.uh[i] >= 75 ? 'text-green-600 font-semibold' : 'text-red-600 font-semibold'}>{student.uh[i]}</span>
                            ) : (<span className="text-gray-400">-</span>)}
                          </TableCell>
                        ))}
                        <TableCell className="text-center font-bold bg-yellow-50 border-r">
                          <span className={student.rataUH >= 75 ? 'text-green-700' : 'text-red-700'}>{student.rataUH.toFixed(1)}</span>
                        </TableCell>
                        <TableCell className="text-center font-bold bg-purple-50 border-r">
                          {manualEntryMode && (
                            student.manualPTS ||
                            (manualAssessmentType === 'pts' && student.pts === undefined)
                          ) ? (
                            renderManualScoreInput(student.studentName, 'pts', 'PTS/STS', student.pts)
                          ) : student.pts !== undefined ? (
                            <span className={student.pts >= 75 ? 'text-green-700' : 'text-red-700'}>{student.pts}</span>
                          ) : (<span className="text-gray-400">-</span>)}
                        </TableCell>
                        <TableCell className="text-center font-bold bg-orange-50 border-r">
                          {manualEntryMode && (
                            student.manualPAS ||
                            (manualAssessmentType === 'pas' && student.pas === undefined)
                          ) ? (
                            renderManualScoreInput(student.studentName, 'pas', 'PAS/ASAT', student.pas)
                          ) : student.pas !== undefined ? (
                            <span className={student.pas >= 75 ? 'text-green-700' : 'text-red-700'}>{student.pas}</span>
                          ) : (<span className="text-gray-400">-</span>)}
                        </TableCell>
                        <TableCell className="text-center font-bold text-lg bg-red-50">
                          <span className={student.nilaiRapor >= 75 ? 'text-green-700' : 'text-red-700'}>{student.nilaiRapor.toFixed(1)}</span>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {viewMode === 'list' && (
        <div className="space-y-6">
          {loading ? (
            <Card><CardContent className="py-12 text-center"><p className="text-gray-500">Memuat data...</p></CardContent></Card>
          ) : grades.length === 0 ? (
            <Card><CardContent className="py-12 text-center"><p className="text-gray-500">Belum ada riwayat data nilai tersimpan.</p></CardContent></Card>
          ) : (
          grades.map((grade) => {
            const stats = calculateStats(grade);
            return (
              <Card key={grade.id}>
                <CardHeader>
                  <div className="flex items-start justify-between">
                    <div>
                      <CardTitle className="flex items-center gap-2">
                        {grade.exam_name}
                        {detectExamType(grade) === 'uh' && (
                          <span className="text-xs font-semibold bg-green-100 text-green-700 px-2 py-0.5 rounded">
                            {detectUhNumber(grade) ? `UH ${detectUhNumber(grade)}` : 'UH (otomatis)'}
                          </span>
                        )}
                      </CardTitle>
                      <CardDescription>
                        {grade.subject} - {grade.class_name} - {grade.exam_title}<br />
                        Tersimpan: {formatTimestamp(grade.created_at)}
                      </CardDescription>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" onClick={() => handleExportCSV(grade)}><Download className="w-4 h-4 mr-2" /> Export CSV</Button>
                      <Button size="sm" variant="destructive" onClick={() => handleDeleteGrade(grade.id)} disabled={loading}>Hapus</Button>
                    </div>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-3 gap-4 mb-4 p-4 bg-gray-50 rounded-lg">
                    <div><p className="text-sm text-gray-600">Rata-rata</p><p className="text-2xl font-bold text-blue-600">{stats.avg}</p></div>
                    <div><p className="text-sm text-gray-600">Nilai Tertinggi</p><p className="text-2xl font-bold text-green-600">{stats.max}</p></div>
                    <div><p className="text-sm text-gray-600">Nilai Terendah</p><p className="text-2xl font-bold text-red-600">{stats.min}</p></div>
                  </div>
                  <div className="overflow-x-auto border rounded-lg">
                    <Table>
                      <TableHeader>
                        <TableRow className="bg-gradient-to-r from-blue-50 to-indigo-50">
                          <TableHead className="font-semibold w-16 text-center">No</TableHead>
                          <TableHead className="font-semibold">Nama Siswa</TableHead>
                          <TableHead className="text-center font-semibold">Total Skor</TableHead>
                          <TableHead className="text-center font-semibold">Nilai Akhir</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {grade.grades.map((g, idx) => (
                          <TableRow key={idx} className="hover:bg-gray-50">
                            <TableCell className="font-medium text-center">{idx + 1}</TableCell>
                            <TableCell className="font-semibold text-gray-700">{g.studentName}</TableCell>
                            <TableCell className="text-center font-medium text-blue-600">{g.totalScore}</TableCell>
                            <TableCell className="text-center">
                              <span className={`font-bold text-lg ${g.finalGrade !== undefined ? (g.finalGrade >= 75 ? 'text-green-600' : 'text-red-600') : 'text-gray-700'}`}>
                                {g.finalGrade !== undefined ? g.finalGrade : g.totalScore}
                              </span>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </CardContent>
              </Card>
            );
          })
          )}
        </div>
      )}

    </div>
  );
}
