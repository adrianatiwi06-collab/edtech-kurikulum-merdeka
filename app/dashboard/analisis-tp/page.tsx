'use client';

import { useState, useEffect } from 'react';
import { collection, doc, getDoc, getDocs, query, setDoc, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { ExamTemplate, Grade, TPAchievementAnalysis, QuestionBank } from '@/types';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import AnalisisKelasUjian from '@/components/AnalisisKelasUjian';
import AssessmentReports from '@/components/AssessmentReports';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Info,
  Save,
  Search,
  School,
  TrendingUp,
  UserRound,
  Users
} from 'lucide-react';
import {
  calculateTPRecapPercentage as calculateTPRecapScorePercentage,
  type TPRecapQuestion
} from '@/lib/utils/tp-recap';
import { getRecommendedTPs } from '@/lib/utils/tp-interventions';

type SourceType = 'template' | 'bank_soal' | 'manual';
type FollowUpStatus = 'direncanakan' | 'berjalan' | 'selesai';

interface FollowUpDraft {
  target_tp_ids: string[];
  activity: string;
  planned_date: string;
  reassessment_score: string;
  notes: string;
  status: FollowUpStatus;
}

interface FollowUpRecord {
  user_id: string;
  grade_id: string;
  class_id: string;
  class_name: string;
  subject: string;
  exam_title: string;
  student_id: string;
  student_name: string;
  outcome: 'remedial' | 'pengayaan';
  initial_score: number;
  kkm: number;
  target_tps: Array<{ tp_id: string; tp_text: string; percentage: number }>;
  activity: string;
  planned_date: string;
  reassessment_score: number | null;
  notes: string;
  status: FollowUpStatus;
  created_at: string;
  updated_at: string;
}

export default function AnalisisTPPage() {
  const { user } = useAuth();
  
  // Tab state
  const [activeTab, setActiveTab] = useState<'analisis' | 'rekap' | 'rekap-kelas' | 'analisis-kelas' | 'tindak-lanjut'>('analisis');
  
  // Master Filter Options
  const [classList, setClassList] = useState<Array<{ id: string; name: string }>>([]);
  const [subjectList, setSubjectList] = useState<string[]>([]);

  // Tab 1: Analisis Per Ujian
  const [sourceType, setSourceType] = useState<SourceType>('bank_soal');
  const [selectedClassTab1, setSelectedClassTab1] = useState('');
  const [selectedSubjectTab1, setSelectedSubjectTab1] = useState('');
  const [templates, setTemplates] = useState<ExamTemplate[]>([]);
  const [questionBanks, setQuestionBanks] = useState<QuestionBank[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState('');
  const [grades, setGrades] = useState<Grade[]>([]);
  const [selectedGradeId, setSelectedGradeId] = useState('');
  const [analysis, setAnalysis] = useState<TPAchievementAnalysis[]>([]);
  const [loading, setLoading] = useState(false);
  const [kkmInput, setKkmInput] = useState('75');
  const [kkmLoading, setKkmLoading] = useState(false);
  const [kkmSaving, setKkmSaving] = useState(false);
  const [kkmSaved, setKkmSaved] = useState(false);
  const [followUpRecords, setFollowUpRecords] = useState<Record<string, FollowUpRecord>>({});
  const [followUpDrafts, setFollowUpDrafts] = useState<Record<string, FollowUpDraft>>({});
  const [followUpLoading, setFollowUpLoading] = useState(false);
  const [savingFollowUpId, setSavingFollowUpId] = useState('');
  const [followUpSearch, setFollowUpSearch] = useState('');
  const [followUpFilter, setFollowUpFilter] = useState<'semua' | 'remedial' | 'tuntas'>('semua');
  const [selectedFollowUpStudentId, setSelectedFollowUpStudentId] = useState('');
  
  // Tab 2: Rekap Siswa
  const [rekapSelectedClass, setRekapSelectedClass] = useState('');
  const [rekapStudents, setRekapStudents] = useState<Array<{ id: string; name: string; className: string }>>([]);
  const [rekapSelectedStudent, setRekapSelectedStudent] = useState('');
  const [rekapSelectedSubject, setRekapSelectedSubject] = useState('');
  const [rekapData, setRekapData] = useState<any>(null);
  const [rekapLoading, setRekapLoading] = useState(false);
  
  // Tab 3: Rekap Kelas
  const [rekapKelasSelectedClass, setRekapKelasSelectedClass] = useState('');
  const [rekapKelasSelectedSubject, setRekapKelasSelectedSubject] = useState('');
  const [rekapKelasData, setRekapKelasData] = useState<any>(null);
  const [rekapKelasLoading, setRekapKelasLoading] = useState(false);
  const selectedGrade = grades.find(grade => grade.id === selectedGradeId);
  const parsedKKM = Number(kkmInput);
  const isKKMValid = kkmInput.trim() !== ''
    && Number.isFinite(parsedKKM)
    && parsedKKM >= 0
    && parsedKKM <= 100;

  useEffect(() => {
    if (user) {
      loadMasterData();
      loadTemplates();
      loadQuestionBanks();
    }
  }, [user]);

  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'analisis-kelas') {
      setActiveTab('analisis-kelas');
    }
  }, []);

  useEffect(() => {
    if (selectedSourceId || sourceType === 'manual') {
      loadGrades();
    }
  }, [selectedSourceId, sourceType, selectedClassTab1, selectedSubjectTab1]);

  useEffect(() => {
    if (!user || !selectedGrade) {
      setKkmInput('75');
      setKkmLoading(false);
      return;
    }

    let active = true;
    setKkmLoading(true);
    setKkmInput('75');
    setKkmSaved(false);

    const loadSubjectKKM = async () => {
      try {
        const settingSnapshot = await getDoc(
          doc(
            db,
            'users',
            user.uid,
            'subject_kkm',
            encodeURIComponent(selectedGrade.subject)
          )
        );
        if (!active) return;

        if (!settingSnapshot.exists()) {
          setKkmInput('75');
          setKkmSaved(false);
          return;
        }

        const savedKKM = settingSnapshot.data().kkm;
        if (typeof savedKKM !== 'number' || !Number.isFinite(savedKKM) || savedKKM < 0 || savedKKM > 100) {
          throw new Error('Nilai KKM tersimpan tidak valid');
        }
        setKkmInput(String(savedKKM));
        setKkmSaved(true);
      } catch (error) {
        console.error('Error loading subject KKM:', error);
        alert('Gagal memuat KKM mata pelajaran');
      } finally {
        if (active) setKkmLoading(false);
      }
    };

    loadSubjectKKM();
    return () => {
      active = false;
    };
  }, [user, selectedGradeId, grades]);

  useEffect(() => {
    if (!user || !selectedGradeId) {
      setFollowUpRecords({});
      setFollowUpDrafts({});
      setFollowUpLoading(false);
      return;
    }

    let active = true;
    setFollowUpLoading(true);
    setFollowUpRecords({});
    setFollowUpDrafts({});

    const loadFollowUpRecords = async () => {
      try {
        const recordsSnapshot = await getDocs(
          collection(db, 'grades', selectedGradeId, 'interventions')
        );
        if (!active) return;

        const records: Record<string, FollowUpRecord> = {};
        const drafts: Record<string, FollowUpDraft> = {};
        recordsSnapshot.forEach(recordSnapshot => {
          const record = recordSnapshot.data() as FollowUpRecord;
          records[record.student_id] = record;
          drafts[record.student_id] = {
            target_tp_ids: record.target_tps?.map(tp => tp.tp_id) ?? [],
            activity: record.activity ?? '',
            planned_date: record.planned_date ?? '',
            reassessment_score: record.reassessment_score == null
              ? ''
              : String(record.reassessment_score),
            notes: record.notes ?? '',
            status: record.status ?? 'direncanakan'
          };
        });
        setFollowUpRecords(records);
        setFollowUpDrafts(drafts);
      } catch (error) {
        console.error('Error loading follow-up records:', error);
        alert('Gagal memuat catatan remedial dan pengayaan');
      } finally {
        if (active) setFollowUpLoading(false);
      }
    };

    loadFollowUpRecords();
    return () => {
      active = false;
    };
  }, [user, selectedGradeId]);

  // Load Master Classes and Subjects
  const loadMasterData = async () => {
    if (!user) return;
    try {
      const classesQuery = query(collection(db, 'classes'), where('user_id', '==', user.uid));
      const classesSnap = await getDocs(classesQuery);
      const classesMap = new Map<string, string>();
      
      classesSnap.forEach(doc => {
        const data = doc.data();
        const name = data.name || data.nama;
        if (name) classesMap.set(doc.id, String(name));
      });

      const gradesQuery = query(collection(db, 'grades'), where('user_id', '==', user.uid));
      const gradesSnap = await getDocs(gradesQuery);
      const subjectsSet = new Set<string>();

      gradesSnap.forEach(doc => {
        const data = doc.data();
        if (data.class_id && data.class_name) {
          classesMap.set(data.class_id, data.class_name);
        }
        if (data.subject) {
          subjectsSet.add(data.subject);
        }
      });

      const sortedClasses = Array.from(classesMap.entries())
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'id', { numeric: true }));

      setClassList(sortedClasses);
      setSubjectList(Array.from(subjectsSet).sort());
    } catch (error) {
      console.error('Error loading master data:', error);
    }
  };

  const loadTemplates = async () => {
    if (!user) return;
    try {
      const q = query(collection(db, 'exam_templates'), where('user_id', '==', user.uid));
      const snapshot = await getDocs(q);
      const data: ExamTemplate[] = [];
      snapshot.forEach(doc => {
        data.push({ id: doc.id, ...doc.data() } as ExamTemplate);
      });
      setTemplates(data.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))));
    } catch (error) {
      console.error('Error loading templates:', error);
    }
  };

  const loadQuestionBanks = async () => {
    if (!user) return;
    try {
      const q = query(collection(db, 'question_banks'), where('user_id', '==', user.uid));
      const snapshot = await getDocs(q);
      const data: QuestionBank[] = [];
      snapshot.forEach(doc => {
        const qb = { id: doc.id, ...doc.data() } as QuestionBank;
        data.push(qb);
      });
      setQuestionBanks(data.sort((a, b) => {
        const dateA = String((a as any).created_at || (a as any).createdAt || '');
        const dateB = String((b as any).created_at || (b as any).createdAt || '');
        return dateB.localeCompare(dateA);
      }));
    } catch (error) {
      console.error('Error loading question banks:', error);
    }
  };

  // --- FUNGSI INTI UNTUK MENDETEKSI & MEMBONGKAR TEKS TP ---

  // 1. Validator: Menolak teks TP palsu/bawaan dari sistem
  const isValidTpText = (t: any): boolean => {
    if (!t) return false;
    const text = String(t).toLowerCase().trim();
    if (text.length < 5) return false;
    if (text.includes('tujuan pembelajaran soal') || text.includes('materi ujian soal') || text.includes('soal nomor')) return false;
    if (/^(tujuan pembelajaran|tp)\s*\d+$/.test(text)) return false; // Tolak jika cuma "Tujuan Pembelajaran 1"
    return true;
  };

  // 2. Cek apakah di dalam array mapping ada minimal 1 teks TP asli
  const hasValidTp = (list: any[]) => {
    if (!list || !Array.isArray(list) || list.length === 0) return false;
    return list.some(m => isValidTpText(m.tp_text || m.tpText || m.text || m.tp || m.deskripsi || ''));
  };

  // 3. Pembersih dan pembongkar teks TP dari objek soal AI
  const getCleanTpText = (q: any): string => {
    if (!q) return '';
    let text = '';
    
    if (typeof q === 'string') text = q;
    else {
      const keys = ['tp', 'tpText', 'tp_text', 'tujuanPembelajaran', 'tujuan_pembelajaran', 'learningObjective', 'learning_objective', 'indikator', 'indikatorSoal', 'materi', 'kompetensi', 'capaian', 'cp', 'kd', 'tujuan', 'deskripsi', 'iktp'];
      
      for (const k of keys) {
        if (q[k] && typeof q[k] === 'string' && q[k].trim().length > 3) { text = q[k]; break; }
        if (q[k] && typeof q[k] === 'object' && q[k].text && typeof q[k].text === 'string') { text = q[k].text; break; }
      }
      if (!text && q.metadata && typeof q.metadata === 'object') {
        for (const k of keys) {
          if (q.metadata[k] && typeof q.metadata[k] === 'string' && q.metadata[k].trim().length > 3) { text = q.metadata[k]; break; }
        }
      }
      // Mode paksa: cari string panjang apapun yang bukan opsi/soal
      if (!text && typeof q === 'object') {
        for (const key in q) {
          if (typeof q[key] === 'string' && q[key].length > 15 && !['type', 'id', 'question', 'pertanyaan', 'soal', 'pembahasan', 'jawaban', 'explanation', 'correctanswer', 'options', 'pilihan', 'jawabanbenar', 'kuncijawaban'].includes(key.toLowerCase())) {
            text = q[key]; break;
          }
        }
      }
    }
    
    return text ? text.replace(/^(TP\s*\d+[\:\-\.\s]*|\d+[\.\)\-\s]+|Bab\s\d+\s)/i, '').trim() : '';
  };

  // 4. Master Extraction Function
  const extractTpMappingFromGrade = (gradeData: any, currentSourceId?: string) => {
    let source: any = null;

    // A. Cari Referensi Sumber (Bank Soal / Template)
    const targetIds = [
      gradeData.question_bank_id, gradeData.questionBankId, gradeData.bank_soal_id,
      gradeData.exam_template_id, gradeData.examTemplateId, gradeData.template_id, currentSourceId
    ].filter(Boolean).map(String);

    for (const id of targetIds) {
      source = questionBanks.find(q => String(q.id) === id) || templates.find(t => String(t.id) === id);
      if (source) break;
    }
    
    // Pencarian cadangan menggunakan judul ujian
    if (!source) {
      const normalize = (s: string) => String(s || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
      const gradeTitle = normalize(gradeData.exam_title || gradeData.examTitle || gradeData.exam_name);
      if (gradeTitle) {
        source = questionBanks.find(q => normalize(q.examTitle || (q as any).exam_title) === gradeTitle) ||
                 templates.find(t => normalize((t as any).exam_name || (t as any).examName) === gradeTitle);
      }
    }

    // B. Coba ekstrak dari mapping nilai (Grade Data) - Abaikan jika isinya palsu
    const gradeMappings = gradeData.tp_mapping || gradeData.question_tp_mapping || gradeData.tp_details;
    if (hasValidTp(gradeMappings)) {
      return gradeMappings.map((m: any, idx: number) => ({
        question_number: m.question_number || m.questionNumber || idx + 1,
        tp_id: m.tp_id || m.tpId || `tp_${idx}`,
        tp_text: getCleanTpText(m.tp_text || m.tpText || m.text) || m.tp_text,
        question_type: m.question_type || m.questionType || 'PG'
      }));
    }

    // C. Bongkar Bank Soal jika ditemukan
    if (source) {
      // Cek top-level mapping di Bank Soal
      const sourceMappings = source.question_tp_mapping || source.tp_mapping || source.tp_details || source.tp_list;
      if (hasValidTp(sourceMappings)) {
        return sourceMappings.map((m: any, idx: number) => ({
          question_number: m.question_number || m.questionNumber || idx + 1,
          tp_id: m.tp_id || m.tpId || `tp_${idx}`,
          tp_text: getCleanTpText(m.tp_text || m.tpText || m.text) || m.tp_text,
          question_type: m.question_type || m.questionType || 'PG'
        }));
      }

      // Jika kosong, bongkar paksa ke dalam objek butir soal per soal (Paling sering terjadi di Kelas 2 Baru)
      const extractedQuestions: any[] = [];
      let mcList: any[] = [];
      let essayList: any[] = [];
      let sq = source.questions;
      
      if (typeof sq === 'string') { try { sq = JSON.parse(sq); } catch(e){} }

      if (Array.isArray(sq)) {
        mcList = sq.filter((q:any) => q.type !== 'essay' && q.type !== 'isian');
        essayList = sq.filter((q:any) => q.type === 'essay' || q.type === 'isian');
        if (mcList.length === 0 && essayList.length === 0) mcList = sq;
      } else if (sq && typeof sq === 'object') {
        mcList = sq.multipleChoice || sq.multiple_choice || sq.pilihanGanda || sq.pg || [];
        essayList = sq.essay || sq.isian || sq.uraian || [];
      } else {
        mcList = source.multipleChoice || source.multiple_choice || source.pilihanGanda || [];
        essayList = source.essay || source.isian || [];
      }

      mcList.forEach((q: any, idx: number) => {
        const t = getCleanTpText(q);
        extractedQuestions.push({
          question_number: idx + 1,
          tp_id: t ? `tp_pg_${idx}` : `tp_fallback_pg_${idx}`,
          tp_text: t || `Tujuan Pembelajaran Soal ${idx + 1}`,
          question_type: 'PG'
        });
      });

      const pgCount = mcList.length;
      essayList.forEach((q: any, idx: number) => {
        const t = getCleanTpText(q);
        extractedQuestions.push({
          question_number: pgCount + idx + 1,
          tp_id: t ? `tp_es_${idx}` : `tp_fallback_es_${idx}`,
          tp_text: t || `Tujuan Pembelajaran Soal ${pgCount + idx + 1}`,
          question_type: 'Essay'
        });
      });

      if (hasValidTp(extractedQuestions)) {
        // Jika ada minimal 1 TP asli, kembalikan data, berikan label untuk soal yg TP-nya bolong
        return extractedQuestions.map((q:any, idx:number) => ({
          ...q,
          tp_text: isValidTpText(q.tp_text) ? q.tp_text : `Materi Pokok Soal ${idx + 1}`
        }));
      }
    }

    // D. Darurat: Cek apakah soal tersimpan di GradeData
    if (gradeData.questions && Array.isArray(gradeData.questions)) {
      const extractedFromGradeQs = gradeData.questions.map((q:any, idx:number) => ({
        question_number: idx + 1,
        tp_id: `tp_gq_${idx}`,
        tp_text: getCleanTpText(q) || `Tujuan Pembelajaran Soal ${idx + 1}`,
        question_type: q.type === 'essay' ? 'Essay' : 'PG'
      }));
      if (hasValidTp(extractedFromGradeQs)) {
        return extractedFromGradeQs.map((q:any, idx:number) => ({
          ...q,
          tp_text: isValidTpText(q.tp_text) ? q.tp_text : `Materi Pokok Soal ${idx + 1}`
        }));
      }
    }

    // E. Fallback Mutlak jika memang tidak ada data TP sama sekali di manapun
    const sampleGrade = gradeData.grades?.[0];
    const mcCount = sampleGrade?.mcAnswers?.length || gradeData.mc_count || 0;
    const essayCount = sampleGrade?.essayScores?.length || gradeData.essay_count || 0;
    const fallbackList: any[] = [];
    
    for (let i = 1; i <= mcCount; i++) {
      fallbackList.push({ question_number: i, tp_id: `tp_fallback_${i}`, tp_text: `Tujuan Pembelajaran Soal ${i}`, question_type: 'PG' });
    }
    for (let j = 1; j <= essayCount; j++) {
      fallbackList.push({ question_number: mcCount + j, tp_id: `tp_fallback_${mcCount + j}`, tp_text: `Tujuan Pembelajaran Soal ${mcCount + j}`, question_type: 'Essay' });
    }
    
    return fallbackList.length > 0 ? fallbackList : [{ question_number: 1, tp_id: 'tp_1', tp_text: 'Tujuan Pembelajaran', question_type: 'PG' }];
  };

  const loadGrades = async () => {
    if (!user || (sourceType !== 'manual' && !selectedSourceId)) return;
    try {
      let q;
      if (sourceType === 'manual') {
        q = query(
          collection(db, 'grades'),
          where('user_id', '==', user.uid),
          where('manual_assessment', '==', true)
        );
      } else if (sourceType === 'template') {
        q = query(
          collection(db, 'grades'),
          where('user_id', '==', user.uid),
          where('exam_template_id', '==', selectedSourceId)
        );
      } else {
        q = query(
          collection(db, 'grades'),
          where('user_id', '==', user.uid),
          where('question_bank_id', '==', selectedSourceId)
        );
      }

      const snapshot = await getDocs(q);
      const data: Grade[] = [];
      snapshot.forEach(doc => {
        const gradeData = { id: doc.id, ...doc.data() } as Grade;
        const matchesClass = !selectedClassTab1 ||
          gradeData.class_id === selectedClassTab1 ||
          gradeData.class_name === selectedClassTab1;
        const matchesSubject = !selectedSubjectTab1 || gradeData.subject === selectedSubjectTab1;
        if (matchesClass && matchesSubject) {
          data.push(gradeData);
        }
      });
      data.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      setGrades(data);
    } catch (error) {
      console.error('Error loading grades:', error);
    }
  };

  const saveSubjectKKM = async () => {
    if (!user || !selectedGrade || !isKKMValid) {
      alert('Masukkan KKM antara 0 sampai 100');
      return;
    }

    setKkmSaving(true);
    try {
      await setDoc(
        doc(
          db,
          'users',
          user.uid,
          'subject_kkm',
          encodeURIComponent(selectedGrade.subject)
        ),
        {
          user_id: user.uid,
          subject: selectedGrade.subject,
          kkm: parsedKKM,
          updated_at: new Date().toISOString()
        },
        { merge: true }
      );
      setKkmSaved(true);
    } catch (error) {
      console.error('Error saving subject KKM:', error);
      alert('Gagal menyimpan KKM mata pelajaran');
    } finally {
      setKkmSaving(false);
    }
  };

  const getFollowUpDraft = (
    studentId: string,
    suggestedTPIds: string[]
  ): FollowUpDraft => followUpDrafts[studentId] ?? {
    target_tp_ids: suggestedTPIds,
    activity: '',
    planned_date: '',
    reassessment_score: '',
    notes: '',
    status: 'direncanakan'
  };

  const updateFollowUpDraft = (
    studentId: string,
    suggestedTPIds: string[],
    updates: Partial<FollowUpDraft>
  ) => {
    setFollowUpDrafts(current => ({
      ...current,
      [studentId]: {
        ...getFollowUpDraft(studentId, suggestedTPIds),
        ...updates
      }
    }));
  };

  const saveFollowUpRecord = async (
    student: TPAchievementAnalysis,
    draft: FollowUpDraft
  ) => {
    if (!user || !selectedGrade || !isKKMValid) return;
    if (!draft.activity.trim()) {
      alert('Isi bentuk kegiatan remedial atau pengayaan terlebih dahulu');
      return;
    }

    const targetTPs = student.tp_analysis.filter(tp =>
      draft.target_tp_ids.includes(tp.tp_id)
    );
    if (targetTPs.length === 0) {
      alert('Pilih minimal satu Tujuan Pembelajaran sebagai sasaran');
      return;
    }

    const reassessmentScore = draft.reassessment_score.trim() === ''
      ? null
      : Number(draft.reassessment_score);
    if (
      reassessmentScore !== null &&
      (!Number.isFinite(reassessmentScore) || reassessmentScore < 0 || reassessmentScore > 100)
    ) {
      alert('Nilai asesmen ulang harus antara 0 sampai 100');
      return;
    }

    const isPassing = student.overall_percentage >= parsedKKM;
    const recordId = encodeURIComponent(student.student_id);
    const now = new Date().toISOString();
    const record: FollowUpRecord = {
      user_id: user.uid,
      grade_id: selectedGrade.id,
      class_id: selectedGrade.class_id,
      class_name: selectedGrade.class_name,
      subject: selectedGrade.subject,
      exam_title: selectedGrade.exam_title,
      student_id: student.student_id,
      student_name: student.student_name,
      outcome: isPassing ? 'pengayaan' : 'remedial',
      initial_score: student.overall_percentage,
      kkm: parsedKKM,
      target_tps: targetTPs.map(tp => ({
        tp_id: tp.tp_id,
        tp_text: tp.tp_text,
        percentage: tp.percentage
      })),
      activity: draft.activity.trim(),
      planned_date: draft.planned_date,
      reassessment_score: reassessmentScore,
      notes: draft.notes.trim(),
      status: draft.status,
      created_at: followUpRecords[student.student_id]?.created_at ?? now,
      updated_at: now
    };

    setSavingFollowUpId(student.student_id);
    try {
      await setDoc(
        doc(
          db,
          'users',
          user.uid,
          'subject_kkm',
          encodeURIComponent(selectedGrade.subject)
        ),
        {
          user_id: user.uid,
          subject: selectedGrade.subject,
          kkm: parsedKKM,
          updated_at: now
        },
        { merge: true }
      );
      await setDoc(
        doc(db, 'grades', selectedGrade.id, 'interventions', recordId),
        record,
        { merge: true }
      );
      setKkmSaved(true);
      setFollowUpRecords(current => ({
        ...current,
        [student.student_id]: record
      }));
    } catch (error) {
      console.error('Error saving follow-up record:', error);
      alert('Gagal menyimpan tindak lanjut siswa');
    } finally {
      setSavingFollowUpId('');
    }
  };

  const calculateTPAchievement = () => {
    if ((sourceType !== 'manual' && !selectedSourceId) || !selectedGradeId) {
      alert('Pilih sumber dan data nilai terlebih dahulu');
      return;
    }

    const gradeData = grades.find(g => g.id === selectedGradeId);
    if (!gradeData) return;

    setLoading(true);

    try {
      if (sourceType === 'manual') {
        const tpMapping = gradeData.manual_tp_mapping || [];
        if (tpMapping.length === 0) {
          alert('Asesmen manual ini belum dikaitkan dengan TP. Pilih asesmen yang memiliki pemetaan TP.');
          return;
        }

        const manualResults: TPAchievementAnalysis[] = gradeData.grades.map((studentGrade, studentIndex) => {
          const scoredTPs = studentGrade.manual_tp_scores || [];
          const tpAnalysis = tpMapping.flatMap((mapping, tpIndex) => {
            const score = scoredTPs.find(item => item.tp_id === mapping.tp_id)?.score;
            if (typeof score !== 'number') return [];
            const level = score < 50
              ? 'Belum Berkembang'
              : score < 70
                ? 'Mulai Berkembang'
                : score < 85
                  ? 'Berkembang Sesuai Harapan'
                  : 'Sangat Berkembang';
            return [{
              tp_id: mapping.tp_id,
              tp_text: mapping.tp_text,
              chapter: 'Tujuan Pembelajaran',
              questions: [{
                number: tpIndex + 1,
                type: 'Isian' as const,
                max_score: 100,
                student_score: score
              }],
              total_score: score,
              max_possible_score: 100,
              percentage: Math.round(score),
              achievement_level: level as TPAchievementAnalysis['tp_analysis'][number]['achievement_level']
            }];
          });
          const overallScore = typeof studentGrade.finalGrade === 'number'
            ? studentGrade.finalGrade
            : studentGrade.totalScore;
          const studentId = studentGrade.studentId || studentGrade.studentName;
          return {
            id: `${selectedGradeId}_${studentId || studentIndex}`,
            user_id: user!.uid,
            exam_template_id: '',
            exam_name: gradeData.exam_name,
            class_id: gradeData.class_id,
            class_name: gradeData.class_name,
            student_id: studentId,
            student_name: studentGrade.studentName,
            tp_analysis: tpAnalysis,
            overall_score: overallScore,
            overall_percentage: Math.round(overallScore),
            created_at: new Date().toISOString()
          };
        });
        setAnalysis(manualResults);
        return;
      }

      const tpMappingList = extractTpMappingFromGrade(gradeData, selectedSourceId);

      // Pengelompokan soal berdasarkan Teks TP yang sama
      const tpGroups: { [tpKey: string]: {
        tp_id: string;
        tp_text: string;
        questions: Array<{ question_number: number; question_type: 'PG' | 'Essay' }>;
      }} = {};

      tpMappingList.forEach((mapping: any) => {
        const rawText = mapping.tp_text || mapping.tpText || `Soal Nomor ${mapping.question_number}`;
        const tpText = rawText.trim();
        const tpKey = tpText.toLowerCase();
        const qNum = mapping.question_number || mapping.questionNumber;
        const qType = mapping.question_type || mapping.questionType || 'PG';

        if (!tpGroups[tpKey]) {
          tpGroups[tpKey] = {
            tp_id: mapping.tp_id || tpKey,
            tp_text: tpText,
            questions: []
          };
        }
        tpGroups[tpKey].questions.push({
          question_number: Number(qNum),
          question_type: qType === 'Essay' || qType === 'Isian' ? 'Essay' : 'PG'
        });
      });

      let pgWeight = 1;
      let essayWeight = 1;
      let pgCount = 0;
      let maxScore = 100;
      let examName = gradeData.exam_title;

      if (sourceType === 'template') {
        const template = templates.find(t => t.id === selectedSourceId);
        if (template) {
          pgWeight = template.multiple_choice?.weight || 1;
          essayWeight = template.essay?.weight || 1;
          pgCount = template.multiple_choice?.count || 0;
          maxScore = template.max_score || 100;
          examName = template.exam_name;
        }
      } else {
        const qb = questionBanks.find(q => q.id === selectedSourceId);
        if (qb) {
          pgWeight = qb.questions?.multipleChoice?.[0]?.weight || 1;
          essayWeight = qb.questions?.essay?.[0]?.weight || 1;
          pgCount = qb.questions?.multipleChoice?.length || 0;
          maxScore = qb.questions.multipleChoice.reduce(
            (sum, question) => sum + (question.weight ?? 1),
            0
          ) + qb.questions.essay.reduce(
            (sum, question) => sum + (question.weight ?? 10),
            0
          );
          examName = qb.examTitle;
        }
      }

      const results: TPAchievementAnalysis[] = [];

      gradeData.grades?.forEach((studentGrade) => {
        const tpAnalysis = Object.values(tpGroups).map((tpGroup) => {
          const questions: any[] = [];
          let totalScore = 0;
          let maxPossibleScore = 0;

          tpGroup.questions.forEach(({ question_number, question_type }) => {
            if (question_type === 'PG') {
              const answerIndex = question_number - 1;
              const studentAnswer = studentGrade.mcAnswers?.[answerIndex];

              let correctAnswer = '';
              let weight = pgWeight;

              if (sourceType === 'template') {
                const template = templates.find(t => t.id === selectedSourceId);
                if (template) {
                  correctAnswer = template.multiple_choice?.answer_keys?.[answerIndex] || '';
                  weight = template.multiple_choice?.weight || pgWeight;
                }
              } else {
                const qb = questionBanks.find(q => q.id === selectedSourceId);
                if (qb) {
                  correctAnswer = qb.questions?.multipleChoice?.[answerIndex]?.correctAnswer || '';
                  weight = qb.questions?.multipleChoice?.[answerIndex]?.weight || pgWeight;
                }
              }

              const isCorrect = studentAnswer && correctAnswer && String(studentAnswer).toUpperCase() === String(correctAnswer).toUpperCase();
              const score = isCorrect ? weight : 0;

              questions.push({
                number: question_number,
                type: 'PG' as const,
                max_score: weight,
                student_score: score,
                is_correct: isCorrect
              });

              totalScore += score;
              maxPossibleScore += weight;
            } else {
              const essayIndex = question_number - pgCount - 1;
              const score = studentGrade.essayScores?.[essayIndex] || 0;
              let weight = essayWeight;

              questions.push({
                number: question_number,
                type: 'Isian' as const,
                max_score: weight,
                student_score: score
              });

              totalScore += score;
              maxPossibleScore += weight;
            }
          });

          const percentage = maxPossibleScore > 0 ? (totalScore / maxPossibleScore) * 100 : 0;

          let achievementLevel: 'Belum Berkembang' | 'Mulai Berkembang' | 'Berkembang Sesuai Harapan' | 'Sangat Berkembang';
          if (percentage < 50) achievementLevel = 'Belum Berkembang';
          else if (percentage < 70) achievementLevel = 'Mulai Berkembang';
          else if (percentage < 85) achievementLevel = 'Berkembang Sesuai Harapan';
          else achievementLevel = 'Sangat Berkembang';

          return {
            tp_id: tpGroup.tp_id,
            tp_text: tpGroup.tp_text,
            chapter: 'Tujuan Pembelajaran',
            questions,
            total_score: totalScore,
            max_possible_score: maxPossibleScore,
            percentage: Math.round(percentage),
            achievement_level: achievementLevel
          };
        });

        results.push({
          id: `${selectedGradeId}_${studentGrade.studentId}`,
          user_id: user!.uid,
          exam_template_id: sourceType === 'template' ? selectedSourceId : '',
          exam_name: examName,
          class_id: gradeData.class_id,
          class_name: gradeData.class_name,
          student_id: studentGrade.studentId,
          student_name: studentGrade.studentName,
          tp_analysis: tpAnalysis,
          overall_score: studentGrade.totalScore,
          overall_percentage: Math.round(
            typeof studentGrade.finalGrade === 'number'
              ? studentGrade.finalGrade
              : maxScore > 0
                ? (studentGrade.totalScore / maxScore) * 100
                : 0
          ),
          created_at: new Date().toISOString()
        });
      });

      setAnalysis(results);
    } catch (error) {
      console.error('Error calculating TP achievement:', error);
      alert('Gagal menghitung analisis TP');
    } finally {
      setLoading(false);
    }
  };

  const getAchievementColor = (level: string) => {
    switch (level) {
      case 'Sangat Berkembang': return 'bg-green-100 text-green-800 border-green-300';
      case 'Berkembang Sesuai Harapan': return 'bg-blue-100 text-blue-800 border-blue-300';
      case 'Mulai Berkembang': return 'bg-yellow-100 text-yellow-800 border-yellow-300';
      case 'Belum Berkembang': return 'bg-red-100 text-red-800 border-red-300';
      default: return 'bg-gray-100 text-gray-800 border-gray-300';
    }
  };

  const filteredTemplates = templates.filter(t => {
    if (selectedSubjectTab1 && t.subject !== selectedSubjectTab1) return false;
    return true;
  });

  const filteredQuestionBanks = questionBanks.filter(qb => {
    if (selectedSubjectTab1 && qb.subject !== selectedSubjectTab1) return false;
    return true;
  });

  const filteredFollowUpStudents = analysis.filter(student => {
    const isPassing = student.overall_percentage >= parsedKKM;
    const matchesOutcome = followUpFilter === 'semua'
      || (followUpFilter === 'remedial' && !isPassing)
      || (followUpFilter === 'tuntas' && isPassing);
    const matchesSearch = student.student_name
      .toLocaleLowerCase('id')
      .includes(followUpSearch.trim().toLocaleLowerCase('id'));
    return matchesOutcome && matchesSearch;
  });
  const selectedFollowUpStudent = filteredFollowUpStudents.find(
    student => student.student_id === selectedFollowUpStudentId
  ) ?? filteredFollowUpStudents[0];
  const remedialStudentCount = analysis.filter(student => student.overall_percentage < parsedKKM).length;
  const passingStudentCount = analysis.length - remedialStudentCount;
  const passingPercentage = analysis.length > 0
    ? Math.round((passingStudentCount / analysis.length) * 100)
    : 0;
  const remedialPercentage = analysis.length > 0
    ? Math.round((remedialStudentCount / analysis.length) * 100)
    : 0;

  // Load Rekap Data per Siswa (Tab 2)
  const loadRekapData = async () => {
    if (!user) return;
    try {
      const gradesQuery = query(collection(db, 'grades'), where('user_id', '==', user.uid));
      const gradesSnapshot = await getDocs(gradesQuery);

      const studentsMap = new Map<string, { id: string; name: string; className: string }>();

      gradesSnapshot.forEach(doc => {
        const grade = doc.data() as Grade;
        if (!rekapSelectedClass || grade.class_id === rekapSelectedClass || grade.class_name === rekapSelectedClass) {
          grade.grades?.forEach(g => {
            studentsMap.set(g.studentId, {
              id: g.studentId,
              name: g.studentName,
              className: grade.class_name
            });
          });
        }
      });

      setRekapStudents(Array.from(studentsMap.values()).sort((a, b) => a.name.localeCompare(b.name)));
    } catch (error) {
      console.error('Error loading rekap students:', error);
    }
  };

  useEffect(() => {
    if (user && activeTab === 'rekap') {
      loadRekapData();
    }
  }, [user, activeTab, rekapSelectedClass]);

  const calculateTPRecapPercentage = (
    grade: Grade,
    studentData: Grade['grades'][number],
    questions: TPRecapQuestion[],
    answerKeys: string[]
  ) => {
    const template = grade.exam_template_id
      ? templates.find(item => item.id === grade.exam_template_id)
      : undefined;
    const questionBank = !template && grade.question_bank_id
      ? questionBanks.find(item => item.id === grade.question_bank_id)
      : undefined;
    const pgCount = template?.multiple_choice.count
      ?? questionBank?.questions.multipleChoice.length
      ?? answerKeys.length;
    const essayCount = template?.essay.count
      ?? questionBank?.questions.essay.length
      ?? 0;
    const weights = {
      multipleChoice: Array.from({ length: pgCount }, (_, index) =>
        template?.multiple_choice.weight
          ?? questionBank?.questions.multipleChoice[index]?.weight
          ?? 1
      ),
      essay: Array.from({ length: essayCount }, (_, index) =>
        template?.essay.weight
          ?? questionBank?.questions.essay[index]?.weight
          ?? 10
      )
    };

    return calculateTPRecapScorePercentage(
      questions,
      studentData.mcAnswers ?? [],
      studentData.essayScores ?? [],
      answerKeys,
      weights
    );
  };

  const loadStudentRekapBySubject = async () => {
    if (!user || !rekapSelectedStudent || !rekapSelectedSubject) return;
    setRekapLoading(true);

    try {
      const gradesQuery = query(
        collection(db, 'grades'),
        where('user_id', '==', user.uid),
        where('subject', '==', rekapSelectedSubject)
      );
      const gradesSnapshot = await getDocs(gradesQuery);

      const tpAchievements: any = {};
      let totalExams = 0;

      gradesSnapshot.forEach(doc => {
        const grade = doc.data() as Grade;
        const studentData = grade.grades?.find(g => g.studentId === rekapSelectedStudent);
        if (!studentData) return;

        totalExams++;

        let answerKeys: string[] = [];
        if (grade.exam_template_id) {
          const template = templates.find(t => t.id === grade.exam_template_id);
          if (template) answerKeys = template.multiple_choice?.answer_keys || [];
        } else if (grade.question_bank_id) {
          const qb = questionBanks.find(q => q.id === grade.question_bank_id);
          if (qb) answerKeys = qb.questions?.multipleChoice?.map(q => q.correctAnswer) || [];
        }

        const tpMappingList = extractTpMappingFromGrade(grade, grade.question_bank_id || grade.exam_template_id);

        const tpGroups: Record<string, { tp_text: string; questions: TPRecapQuestion[] }> = {};
        tpMappingList.forEach((mapping: any) => {
          const tpText = mapping.tp_text || mapping.tpText || `Soal Nomor ${mapping.question_number}`;
          const tpKey = tpText.trim().toLowerCase();
          if (!tpGroups[tpKey]) {
            tpGroups[tpKey] = { tp_text: tpText.trim(), questions: [] };
          }
          tpGroups[tpKey].questions.push({
            number: Number(mapping.question_number || mapping.questionNumber),
            type: String(mapping.question_type || mapping.questionType || 'PG')
          });
        });

        Object.entries(tpGroups).forEach(([tpKey, tpData]) => {
          const percentage = calculateTPRecapPercentage(
            grade,
            studentData,
            tpData.questions,
            answerKeys
          );
          if (!tpAchievements[tpKey]) {
            tpAchievements[tpKey] = {
              tp_id: tpKey,
              tp_text: tpData.tp_text,
              achievements: [],
              average: 0
            };
          }

          tpAchievements[tpKey].achievements.push({
            exam_name: grade.exam_title,
            percentage: Math.round(percentage)
          });
        });
      });

      Object.values(tpAchievements).forEach((tp: any) => {
        const sum = tp.achievements.reduce((acc: number, a: any) => acc + a.percentage, 0);
        tp.average = Math.round(sum / (tp.achievements.length || 1));
      });

      setRekapData({
        student: rekapStudents.find((s: any) => s.id === rekapSelectedStudent),
        subject: rekapSelectedSubject,
        totalExams,
        tpAchievements: Object.values(tpAchievements)
      });
    } catch (error) {
      console.error('Error loading student rekap:', error);
      alert('Gagal memuat data rekap');
    } finally {
      setRekapLoading(false);
    }
  };

  // Load Rekap Kelas Data (Tab 3)
  const loadClassRekapBySubject = async () => {
    if (!user || !rekapKelasSelectedClass || !rekapKelasSelectedSubject) return;
    setRekapKelasLoading(true);

    try {
      const gradesQuery = query(
        collection(db, 'grades'),
        where('user_id', '==', user.uid),
        where('subject', '==', rekapKelasSelectedSubject)
      );
      const gradesSnapshot = await getDocs(gradesQuery);

      const tpAchievements: any = {};
      let totalExams = 0;
      let totalStudents = new Set<string>();

      gradesSnapshot.forEach(doc => {
        const grade = doc.data() as Grade;
        if (grade.class_id !== rekapKelasSelectedClass && grade.class_name !== rekapKelasSelectedClass) return;

        totalExams++;

        let answerKeys: string[] = [];
        if (grade.exam_template_id) {
          const template = templates.find(t => t.id === grade.exam_template_id);
          if (template) answerKeys = template.multiple_choice?.answer_keys || [];
        } else if (grade.question_bank_id) {
          const qb = questionBanks.find(q => q.id === grade.question_bank_id);
          if (qb) answerKeys = qb.questions?.multipleChoice?.map(q => q.correctAnswer) || [];
        }

        const tpMappingList = extractTpMappingFromGrade(grade, grade.question_bank_id || grade.exam_template_id);

        grade.grades?.forEach(studentData => {
          totalStudents.add(studentData.studentId);

          const tpGroups: Record<string, { tp_text: string; questions: TPRecapQuestion[] }> = {};
          tpMappingList.forEach((mapping: any) => {
            const tpText = mapping.tp_text || mapping.tpText || `Soal Nomor ${mapping.question_number}`;
            const tpKey = tpText.trim().toLowerCase();
            if (!tpGroups[tpKey]) {
              tpGroups[tpKey] = { tp_text: tpText.trim(), questions: [] };
            }
            tpGroups[tpKey].questions.push({
              number: Number(mapping.question_number || mapping.questionNumber),
              type: String(mapping.question_type || mapping.questionType || 'PG')
            });
          });

          Object.entries(tpGroups).forEach(([tpKey, tpData]) => {
            const percentage = calculateTPRecapPercentage(
              grade,
              studentData,
              tpData.questions,
              answerKeys
            );
            if (!tpAchievements[tpKey]) {
              tpAchievements[tpKey] = {
                tp_id: tpKey,
                tp_text: tpData.tp_text,
                achievements: []
              };
            }
            tpAchievements[tpKey].achievements.push(percentage);
          });
        });
      });

      Object.values(tpAchievements).forEach((tp: any) => {
        const sum = tp.achievements.reduce((acc: number, val: number) => acc + val, 0);
        tp.average = Math.round(sum / (tp.achievements.length || 1));
        tp.distribution = {
          sangatBerkembang: tp.achievements.filter((p: number) => p >= 85).length,
          berkembangSesuai: tp.achievements.filter((p: number) => p >= 70 && p < 85).length,
          mulaiBerkembang: tp.achievements.filter((p: number) => p >= 50 && p < 70).length,
          belumBerkembang: tp.achievements.filter((p: number) => p < 50).length
        };
      });

      const selectedClassName = classList.find(c => c.id === rekapKelasSelectedClass || c.name === rekapKelasSelectedClass)?.name || rekapKelasSelectedClass;

      setRekapKelasData({
        className: selectedClassName,
        subject: rekapKelasSelectedSubject,
        totalExams,
        totalStudents: totalStudents.size,
        tpAchievements: Object.values(tpAchievements)
      });
    } catch (error) {
      console.error('Error loading class rekap:', error);
      alert('Gagal memuat data rekap kelas');
    } finally {
      setRekapKelasLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="dashboard-page-header">
        <h1 className="dashboard-page-title">Analisis Ketercapaian TP</h1>
        <p className="dashboard-page-description">
          Analisis pencapaian Tujuan Pembelajaran per siswa berdasarkan hasil ujian
        </p>
        {selectedGrade && (
          <p className="mt-3 inline-flex max-w-full items-center rounded-full border border-slate-200 bg-white/80 px-3 py-1.5 text-xs font-medium text-slate-700 sm:text-sm">
            {selectedGrade.class_name} ({selectedGrade.subject}) · {selectedGrade.exam_title}
          </p>
        )}
      </div>

      {/* Tab Navigation */}
      <div className="-mx-1 overflow-x-auto px-1">
        <div className="flex min-w-max gap-5 border-b border-slate-200">
        <button
          onClick={() => setActiveTab('analisis')}
          className={`inline-flex items-center gap-2 border-b-2 px-2 py-3 text-sm font-medium transition-colors ${
            activeTab === 'analisis'
              ? 'border-teal-700 text-teal-800'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <BarChart3 className="h-4 w-4" aria-hidden="true" />
          Analisis Per Ujian
        </button>
        <button
          onClick={() => setActiveTab('rekap')}
          className={`inline-flex items-center gap-2 border-b-2 px-2 py-3 text-sm font-medium transition-colors ${
            activeTab === 'rekap'
              ? 'border-teal-700 text-teal-800'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <TrendingUp className="h-4 w-4" aria-hidden="true" />
          Rekap Ketercapaian TP
        </button>
        <button
          onClick={() => setActiveTab('rekap-kelas')}
          className={`inline-flex items-center gap-2 border-b-2 px-2 py-3 text-sm font-medium transition-colors ${
            activeTab === 'rekap-kelas'
              ? 'border-teal-700 text-teal-800'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <School className="h-4 w-4" aria-hidden="true" />
          Rekap Kelas
        </button>
        <button
          onClick={() => setActiveTab('analisis-kelas')}
          className={`inline-flex items-center gap-2 border-b-2 px-2 py-3 text-sm font-medium transition-colors ${
            activeTab === 'analisis-kelas'
              ? 'border-teal-700 text-teal-800'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <BarChart3 className="h-4 w-4" aria-hidden="true" />
          Analisis Kelas per Ujian
        </button>
        <button
          onClick={() => setActiveTab('tindak-lanjut')}
          className={`inline-flex items-center gap-2 border-b-2 px-2 py-3 text-sm font-medium transition-colors ${
            activeTab === 'tindak-lanjut'
              ? 'border-teal-700 text-teal-800'
              : 'border-transparent text-slate-600 hover:text-slate-900'
          }`}
        >
          <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
          Remedial & Pengayaan
        </button>
        </div>
      </div>

      {selectedGrade && analysis.length > 0 && isKKMValid
        && (activeTab === 'analisis' || activeTab === 'tindak-lanjut') && (
          <AssessmentReports
            grade={selectedGrade}
            analysis={analysis}
            followUpRecords={followUpRecords}
            kkm={parsedKKM}
            kkmSaved={kkmSaved}
            kkmLoading={kkmLoading}
            followUpLoading={followUpLoading}
            teacherName={user?.displayName || ''}
          />
        )}

      {/* Tab 1: Analisis Per Ujian */}
      {activeTab === 'analisis' && (
        <div className="space-y-4">
          <Card className="p-6">
            <label className="block text-sm font-medium mb-3">Sumber Soal</label>
            <div className="flex gap-4">
              <Button
                variant={sourceType === 'template' ? 'default' : 'outline'}
                onClick={() => {
                  setSourceType('template');
                  setSelectedSourceId('');
                  setSelectedGradeId('');
                  setAnalysis([]);
                }}
              >
                📝 Template Ujian
              </Button>
              <Button
                variant={sourceType === 'bank_soal' ? 'default' : 'outline'}
                onClick={() => {
                  setSourceType('bank_soal');
                  setSelectedSourceId('');
                  setSelectedGradeId('');
                  setAnalysis([]);
                }}
              >
                📚 Bank Soal (Generate AI)
              </Button>
              <Button
                variant={sourceType === 'manual' ? 'default' : 'outline'}
                onClick={() => {
                  setSourceType('manual');
                  setSelectedSourceId('');
                  setSelectedGradeId('');
                  setAnalysis([]);
                }}
              >
                Input Manual
              </Button>
            </div>
          </Card>

          {/* Filters Tab 1 */}
          <Card className="p-6">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div>
                <label className="block text-sm font-medium mb-2">Mata Pelajaran</label>
                <select
                  className="w-full p-2 border rounded"
                  value={selectedSubjectTab1}
                  onChange={(e) => {
                    setSelectedSubjectTab1(e.target.value);
                    setSelectedSourceId('');
                    setSelectedGradeId('');
                    setAnalysis([]);
                  }}
                >
                  <option value="">Semua Mapel...</option>
                  {subjectList.map((subject) => (
                    <option key={subject} value={subject}>{subject}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">Kelas</label>
                <select
                  className="w-full p-2 border rounded"
                  value={selectedClassTab1}
                  onChange={(e) => {
                    setSelectedClassTab1(e.target.value);
                    setSelectedGradeId('');
                    setAnalysis([]);
                  }}
                >
                  <option value="">Semua Kelas...</option>
                  {classList.map((cls) => (
                    <option key={cls.id} value={cls.id}>{cls.name}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">
                  {sourceType === 'manual' ? 'Sumber Asesmen' : sourceType === 'template' ? 'Template Ujian' : 'Bank Soal'}
                </label>
                {sourceType === 'manual' ? (
                  <p className="rounded border bg-emerald-50 p-2 text-sm text-emerald-800">
                    Pilih asesmen manual bernama yang sudah dikaitkan dengan TP.
                  </p>
                ) : (
                  <select
                    className="w-full p-2 border rounded"
                    value={selectedSourceId}
                    onChange={(e) => {
                      setSelectedSourceId(e.target.value);
                      setSelectedGradeId('');
                      setAnalysis([]);
                    }}
                  >
                    <option value="">Pilih...</option>
                    {sourceType === 'template' ? (
                      filteredTemplates.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.exam_name} ({t.subject || 'Umum'})
                        </option>
                      ))
                    ) : (
                      filteredQuestionBanks.map((qb) => (
                        <option key={qb.id} value={qb.id}>
                          {qb.examTitle} ({qb.subject || 'Umum'})
                        </option>
                      ))
                    )}
                  </select>
                )}
              </div>

              <div>
                <label className="block text-sm font-medium mb-2">Pilih Data Koreksi</label>
                <select
                  className="w-full p-2 border rounded"
                  value={selectedGradeId}
                  onChange={(e) => {
                    setSelectedGradeId(e.target.value);
                    setAnalysis([]);
                  }}
                  disabled={sourceType !== 'manual' && !selectedSourceId}
                >
                  <option value="">Pilih Data Koreksi...</option>
                  {grades.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.class_name} - {g.exam_name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="mt-4 flex justify-end">
              <Button
                onClick={calculateTPAchievement}
                disabled={(sourceType !== 'manual' && !selectedSourceId) || !selectedGradeId || loading}
                className="w-full md:w-auto px-8"
              >
                {loading ? 'Menghitung...' : '🔍 Analisis TP'}
              </Button>
            </div>
          </Card>

          {/* Results */}
          {analysis.length > 0 && (
            <div className="space-y-4">
              <h2 className="text-xl font-semibold">Hasil Analisis ({analysis.length} Siswa)</h2>
              {analysis.map((student) => (
                <Card key={student.id} className="p-6">
                  <div className="flex justify-between items-start mb-4">
                    <div>
                      <h3 className="text-lg font-semibold">{student.student_name}</h3>
                      <p className="text-sm text-muted-foreground">{student.class_name} - {student.exam_name}</p>
                    </div>
                    <div className="text-right">
                      <p className="text-2xl font-bold">{student.overall_score}</p>
                      <p className="text-sm text-muted-foreground">{student.overall_percentage}%</p>
                    </div>
                  </div>

                  <div className="space-y-3">
                    {student.tp_analysis.map((tp) => (
                      <div key={tp.tp_id} className="border rounded-lg p-4 bg-slate-50 space-y-2">
                        <div className="flex justify-between items-start">
                          <div className="flex-1">
                            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Tujuan Pembelajaran</p>
                            <p className="text-sm font-medium text-gray-800 mt-1">{tp.tp_text}</p>
                          </div>
                          <div className="text-right ml-4">
                            <p className="font-bold text-base">{tp.total_score}/{tp.max_possible_score}</p>
                            <p className="text-xs text-muted-foreground">{tp.percentage}%</p>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 pt-2">
                          <span className={`px-3 py-1 rounded-full text-xs font-medium border ${getAchievementColor(tp.achievement_level)}`}>
                            {tp.achievement_level}
                          </span>
                          <div className="flex-1 bg-gray-200 rounded-full h-2 overflow-hidden">
                            <div
                              className={`h-full transition-all ${
                                tp.percentage >= 85 ? 'bg-green-500' :
                                tp.percentage >= 70 ? 'bg-blue-500' :
                                tp.percentage >= 50 ? 'bg-yellow-500' : 'bg-red-500'
                              }`}
                              style={{ width: `${tp.percentage}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'tindak-lanjut' && (
        <div className="space-y-4">
          {!selectedGradeId && (
            <Card className="p-6 space-y-3">
              <h2 className="text-lg font-semibold">Pilih data evaluasi terlebih dahulu</h2>
              <p className="text-sm text-muted-foreground">
                Pilih sumber soal dan data koreksi di tab Analisis Per Ujian, lalu kembali ke sini untuk melihat sasaran remedial dan pengayaan.
              </p>
              <Button onClick={() => setActiveTab('analisis')} className="w-full md:w-auto">
                Buka Analisis Per Ujian
              </Button>
            </Card>
          )}

          {selectedGradeId && analysis.length === 0 && (
            <Card className="p-6 space-y-3">
              <h2 className="text-lg font-semibold">Analisis TP belum tersedia</h2>
              <p className="text-sm text-muted-foreground">
                {selectedGrade
                  ? `${selectedGrade.class_name} • ${selectedGrade.subject} • ${selectedGrade.exam_title}`
                  : 'Data koreksi yang dipilih'}
              </p>
              <Button
                onClick={calculateTPAchievement}
                disabled={!selectedSourceId || loading}
                className="w-full md:w-auto"
              >
                {loading ? 'Menghitung...' : 'Hitung Analisis TP'}
              </Button>
            </Card>
          )}

          {selectedGradeId && analysis.length > 0 && selectedGrade && (
            <>
              <Card className="p-4 sm:p-5">
                <div className="grid gap-5 xl:grid-cols-[minmax(17rem,0.95fr)_minmax(0,1.8fr)] xl:items-center">
                  <section className="space-y-3">
                    <div>
                      <h2 className="text-lg font-semibold text-slate-900">Pengaturan KKM {selectedGrade.subject}</h2>
                      <p className="mt-1 text-sm text-slate-600">
                        {selectedGrade.class_name} · {selectedGrade.exam_title}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="w-28">
                        <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="subject-kkm">
                          Nilai KKM
                        </label>
                        <input
                          id="subject-kkm"
                          type="number"
                          min="0"
                          max="100"
                          step="1"
                          value={kkmInput}
                          onChange={event => {
                            setKkmInput(event.target.value);
                            setKkmSaved(false);
                          }}
                          className="input-elegant w-full px-3 py-2 text-sm"
                        />
                      </div>
                      <Button
                        onClick={saveSubjectKKM}
                        disabled={kkmSaving || kkmLoading || !isKKMValid}
                        className="inline-flex items-center gap-2"
                      >
                        <Save className="h-4 w-4" aria-hidden="true" />
                        {kkmSaving ? 'Menyimpan...' : 'Simpan KKM'}
                      </Button>
                      {kkmSaved && (
                        <p role="status" className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-800">
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          KKM tersimpan
                        </p>
                      )}
                    </div>
                    {kkmLoading ? (
                      <p role="status" className="text-sm text-slate-600">Memuat KKM mata pelajaran...</p>
                    ) : !isKKMValid ? (
                      <p role="alert" className="text-sm font-medium text-red-700">
                        KKM harus berupa angka antara 0 sampai 100.
                      </p>
                    ) : (
                      <p className="flex items-start gap-2 text-xs leading-5 text-slate-600">
                        <Info className="mt-0.5 h-4 w-4 shrink-0 text-teal-800" aria-hidden="true" />
                        Nilai di bawah KKM perlu remedial. TP &lt;70% diprioritaskan untuk remedial; TP ≥85% untuk pengayaan.
                      </p>
                    )}
                  </section>

                  {!kkmLoading && isKKMValid && (
                    <section className="grid gap-3 sm:grid-cols-3" aria-label="Ringkasan ketuntasan kelas">
                      <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-4">
                        <div className="flex items-center gap-2 text-sm font-medium text-blue-900">
                          <Users className="h-4 w-4" aria-hidden="true" />
                          Jumlah siswa
                        </div>
                        <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">{analysis.length}</p>
                        <p className="text-xs text-slate-600">Dalam evaluasi ini</p>
                      </div>
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-4">
                        <div className="flex items-center gap-2 text-sm font-medium text-emerald-900">
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          Tuntas (≥ {parsedKKM})
                        </div>
                        <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">
                          {passingStudentCount} <span className="text-sm font-medium text-emerald-800">({passingPercentage}%)</span>
                        </p>
                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-emerald-100" aria-hidden="true">
                          <div className="h-full rounded-full bg-emerald-600" style={{ width: `${passingPercentage}%` }} />
                        </div>
                      </div>
                      <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-4">
                        <div className="flex items-center gap-2 text-sm font-medium text-amber-900">
                          <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                          Perlu remedial (&lt; {parsedKKM})
                        </div>
                        <p className="mt-2 text-2xl font-semibold tabular-nums text-slate-900">
                          {remedialStudentCount} <span className="text-sm font-medium text-amber-900">({remedialPercentage}%)</span>
                        </p>
                        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-amber-100" aria-hidden="true">
                          <div className="h-full rounded-full bg-amber-500" style={{ width: `${remedialPercentage}%` }} />
                        </div>
                      </div>
                    </section>
                  )}
                </div>
              </Card>

              {kkmLoading || !isKKMValid ? null : (
                <div className="grid items-start gap-5 xl:grid-cols-[minmax(17rem,0.8fr)_minmax(0,1.5fr)]">
                  <Card className="p-4 sm:p-5">
                    <div className="space-y-4">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <h3 className="text-lg font-semibold text-slate-900">Daftar siswa</h3>
                          <p className="mt-1 text-sm text-slate-600">
                            {filteredFollowUpStudents.length} dari {analysis.length} siswa
                          </p>
                        </div>
                        <Users className="h-5 w-5 shrink-0 text-teal-800" aria-hidden="true" />
                      </div>

                      <div className="flex rounded-lg bg-slate-100 p-1" role="group" aria-label="Filter siswa">
                        {([
                          ['semua', `Semua (${analysis.length})`],
                          ['remedial', `Remedial (${remedialStudentCount})`],
                          ['tuntas', `Tuntas (${passingStudentCount})`]
                        ] as const).map(([filter, label]) => (
                          <button
                            key={filter}
                            type="button"
                            onClick={() => setFollowUpFilter(filter)}
                            aria-pressed={followUpFilter === filter}
                            className={`min-w-0 flex-1 rounded-md px-2 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-1 sm:text-sm ${
                              followUpFilter === filter
                                ? 'bg-white text-teal-900 shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>

                      <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" aria-hidden="true" />
                        <input
                          type="search"
                          value={followUpSearch}
                          onChange={event => setFollowUpSearch(event.target.value)}
                          aria-label="Cari nama siswa"
                          placeholder="Cari siswa..."
                          className="input-elegant w-full py-2.5 pl-9 pr-3 text-sm"
                        />
                      </div>

                      <div className="max-h-[34rem] space-y-2 overflow-y-auto pr-1">
                        {filteredFollowUpStudents.map(student => {
                          const isPassing = student.overall_percentage >= parsedKKM;
                          const isSelected = selectedFollowUpStudent?.student_id === student.student_id;
                          const progress = Math.max(0, Math.min(100, student.overall_percentage));
                          const statusText = isPassing ? 'Tuntas' : 'Belum tuntas';

                          return (
                            <button
                              key={student.id}
                              type="button"
                              onClick={() => setSelectedFollowUpStudentId(student.student_id)}
                              aria-pressed={isSelected}
                              className={`w-full rounded-xl border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2 ${
                                isSelected
                                  ? 'border-teal-700 bg-teal-50'
                                  : 'border-slate-200 bg-white hover:border-teal-300 hover:bg-slate-50'
                              }`}
                            >
                              <div className="flex items-center gap-3">
                                <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                                  isPassing ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'
                                }`}>
                                  <UserRound className="h-5 w-5" aria-hidden="true" />
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate text-sm font-semibold text-slate-900">
                                    {student.student_name}
                                  </span>
                                  <span className="mt-0.5 block text-xs text-slate-600">
                                    Nilai {student.overall_percentage} · KKM {parsedKKM}
                                  </span>
                                </span>
                                <span className={`shrink-0 rounded-full px-2 py-1 text-[11px] font-semibold ${
                                  isPassing ? 'bg-emerald-100 text-emerald-900' : 'bg-amber-100 text-amber-900'
                                }`}>
                                  {statusText}
                                </span>
                              </div>
                              <span className="mt-3 flex items-center gap-2 pl-[3.25rem]">
                                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200">
                                  <span
                                    className={`block h-full rounded-full ${isPassing ? 'bg-emerald-600' : 'bg-amber-500'}`}
                                    style={{ width: `${progress}%` }}
                                  />
                                </span>
                                <span className="w-12 text-right text-[11px] tabular-nums text-slate-500">
                                  {student.overall_percentage}/100
                                </span>
                              </span>
                            </button>
                          );
                        })}
                        {filteredFollowUpStudents.length === 0 && (
                          <div className="py-10 text-center">
                            <Search className="mx-auto mb-2 h-7 w-7 text-slate-400" aria-hidden="true" />
                            <p className="text-sm font-medium text-slate-800">Siswa tidak ditemukan</p>
                            <p className="mt-1 text-xs text-slate-600">Coba kata pencarian atau filter lain.</p>
                          </div>
                        )}
                      </div>
                    </div>
                  </Card>

                  {selectedFollowUpStudent ? (
                    analysis
                      .filter(student => student.student_id === selectedFollowUpStudent.student_id)
                      .map(student => {
                const isPassing = student.overall_percentage >= parsedKKM;
                const outcome = isPassing ? 'pengayaan' : 'remedial';
                const suggestedTPs = getRecommendedTPs(student.tp_analysis, !isPassing);
                const suggestedTPIds = suggestedTPs.map(tp => tp.tp_id);
                const draft = getFollowUpDraft(student.student_id, suggestedTPIds);
                const savedRecord = followUpRecords[student.student_id];

                return (
                  <Card key={student.id} className="space-y-5 p-4 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-teal-100 text-teal-800">
                          <UserRound className="h-6 w-6" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <h3 className="truncate text-lg font-semibold text-slate-900">{student.student_name}</h3>
                          <p className="text-sm text-slate-600">
                            Nilai akhir: {student.overall_percentage} / KKM: {parsedKKM} · {selectedGrade.class_name}
                          </p>
                        </div>
                      </div>
                      <span className={`inline-flex w-fit items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ${
                        isPassing ? 'bg-emerald-100 text-emerald-900' : 'bg-amber-100 text-amber-900'
                      }`}>
                        {isPassing
                          ? <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          : <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />}
                        {isPassing ? 'Tuntas — Pengayaan' : 'Belum tuntas — Remedial'}
                      </span>
                    </div>

                    <section>
                      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                        <div>
                          <h4 className="font-semibold text-slate-900">
                            {isPassing ? 'Sasaran pengayaan' : 'Sasaran remedial'}
                          </h4>
                          <p className="mt-1 text-xs text-slate-600">
                            {suggestedTPs.length} Tujuan Pembelajaran dipilih berdasarkan capaian siswa.
                          </p>
                        </div>
                        <BookOpen className="h-5 w-5 text-teal-800" aria-hidden="true" />
                      </div>
                      {suggestedTPs.length > 0 ? (
                        <ul className="grid gap-x-5 sm:grid-cols-2">
                          {suggestedTPs.map(tp => {
                            const percentage = Math.max(0, Math.min(100, tp.percentage));
                            return (
                              <li key={tp.tp_id} className="border-b border-slate-200 py-3">
                                <div className="flex items-start justify-between gap-3">
                                  <p className="text-sm font-semibold leading-5 text-slate-900">{tp.tp_text}</p>
                                  <span className={`shrink-0 text-sm font-semibold tabular-nums ${
                                    isPassing ? 'text-emerald-800' : 'text-red-700'
                                  }`}>
                                    {tp.percentage}%
                                  </span>
                                </div>
                                <div className="mt-2 flex items-center justify-between gap-2">
                                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                    isPassing ? 'bg-emerald-100 text-emerald-900' : 'bg-red-100 text-red-800'
                                  }`}>
                                    {isPassing ? 'Sasaran pengayaan' : 'Perlu remedial'}
                                  </span>
                                  <span className="text-xs tabular-nums text-slate-600">
                                    {tp.total_score}/{tp.max_possible_score}
                                  </span>
                                </div>
                                <div
                                  className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200"
                                  role="progressbar"
                                  aria-label={`Capaian ${tp.tp_text}`}
                                  aria-valuemin={0}
                                  aria-valuemax={100}
                                  aria-valuenow={percentage}
                                >
                                  <div
                                    className={`h-full rounded-full ${isPassing ? 'bg-emerald-600' : 'bg-red-500'}`}
                                    style={{ width: `${percentage}%` }}
                                  />
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      ) : (
                        <p className="rounded-lg bg-slate-50 p-4 text-sm text-slate-600">
                          Pemetaan TP belum tersedia untuk menentukan sasaran otomatis.
                        </p>
                      )}
                    </section>

                    <div className="flex items-start gap-3 rounded-xl border border-teal-100 bg-teal-50/80 p-4">
                      <Info className="mt-0.5 h-5 w-5 shrink-0 text-teal-800" aria-hidden="true" />
                      <div>
                        <p className="text-sm font-semibold text-slate-900">Tindak lanjut pembelajaran</p>
                        <p className="mt-1 text-sm leading-5 text-slate-700">
                          Catat strategi, tanggal pelaksanaan, dan asesmen ulang untuk memantau perkembangan siswa.
                        </p>
                      </div>
                    </div>

                    <details className="border-t border-slate-200 pt-4">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg bg-teal-800 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-teal-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2">
                        <span className="inline-flex items-center gap-2">
                          <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                          {savedRecord
                            ? 'Perbarui catatan tindak lanjut'
                            : isPassing ? 'Catat program pengayaan' : 'Beri tugas remedial'}
                        </span>
                        <ChevronDown className="h-4 w-4" aria-hidden="true" />
                      </summary>
                      <div className="mt-4 space-y-4">
                        <fieldset className="space-y-2">
                          <legend className="text-sm font-medium">Pilih TP sasaran</legend>
                          {student.tp_analysis.map(tp => (
                            <label key={tp.tp_id} className="flex items-start gap-2 text-sm">
                              <input
                                type="checkbox"
                                checked={draft.target_tp_ids.includes(tp.tp_id)}
                                onChange={event => {
                                  const targetTPIds = event.target.checked
                                    ? Array.from(new Set([...draft.target_tp_ids, tp.tp_id]))
                                    : draft.target_tp_ids.filter(id => id !== tp.tp_id);
                                  updateFollowUpDraft(student.student_id, suggestedTPIds, {
                                    target_tp_ids: targetTPIds
                                  });
                                }}
                                className="mt-1"
                              />
                              <span>{tp.tp_text} — {tp.percentage}%</span>
                            </label>
                          ))}
                        </fieldset>

                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                          <div>
                            <label className="block text-sm font-medium mb-2">
                              Bentuk kegiatan / strategi
                            </label>
                            <textarea
                              value={draft.activity}
                              onChange={event => updateFollowUpDraft(
                                student.student_id,
                                suggestedTPIds,
                                { activity: event.target.value }
                              )}
                              rows={3}
                              className="w-full rounded-md border px-3 py-2"
                              placeholder={outcome === 'remedial'
                                ? 'Contoh: bimbingan ulang dan latihan bertahap'
                                : 'Contoh: proyek lanjutan atau soal tantangan'}
                            />
                          </div>
                          <div className="space-y-4">
                            <div>
                              <label className="block text-sm font-medium mb-2">Tanggal pelaksanaan</label>
                              <input
                                type="date"
                                value={draft.planned_date}
                                onChange={event => updateFollowUpDraft(
                                  student.student_id,
                                  suggestedTPIds,
                                  { planned_date: event.target.value }
                                )}
                                className="w-full rounded-md border px-3 py-2"
                              />
                            </div>
                            <div>
                              <label className="block text-sm font-medium mb-2">
                                Nilai asesmen ulang (opsional)
                              </label>
                              <input
                                type="number"
                                min="0"
                                max="100"
                                step="0.01"
                                value={draft.reassessment_score}
                                onChange={event => updateFollowUpDraft(
                                  student.student_id,
                                  suggestedTPIds,
                                  { reassessment_score: event.target.value }
                                )}
                                className="w-full rounded-md border px-3 py-2"
                              />
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                          <div>
                            <label className="block text-sm font-medium mb-2">Catatan perkembangan</label>
                            <textarea
                              value={draft.notes}
                              onChange={event => updateFollowUpDraft(
                                student.student_id,
                                suggestedTPIds,
                                { notes: event.target.value }
                              )}
                              rows={2}
                              className="w-full rounded-md border px-3 py-2"
                            />
                          </div>
                          <div>
                            <label className="block text-sm font-medium mb-2">Status program</label>
                            <select
                              value={draft.status}
                              onChange={event => updateFollowUpDraft(
                                student.student_id,
                                suggestedTPIds,
                                { status: event.target.value as FollowUpStatus }
                              )}
                              className="w-full rounded-md border px-3 py-2"
                            >
                              <option value="direncanakan">Direncanakan</option>
                              <option value="berjalan">Sedang berjalan</option>
                              <option value="selesai">Selesai</option>
                            </select>
                          </div>
                        </div>

                        {savedRecord && (
                          <p className="text-sm text-green-700">
                            Catatan tersimpan. Nilai awal tetap {savedRecord.initial_score}; asesmen ulang dicatat terpisah.
                          </p>
                        )}
                        {savedRecord?.reassessment_score !== null
                          && savedRecord?.reassessment_score !== undefined && (
                            <p className="text-sm text-muted-foreground">
                              Hasil asesmen ulang: {savedRecord.reassessment_score} —{' '}
                              {savedRecord.reassessment_score >= savedRecord.kkm
                                ? 'Tuntas'
                                : 'Belum tuntas'} (berdasarkan KKM {savedRecord.kkm} saat catatan disimpan).
                            </p>
                          )}
                        {followUpLoading && (
                          <p className="text-sm text-muted-foreground">Memuat catatan sebelumnya...</p>
                        )}
                        <Button
                          onClick={() => saveFollowUpRecord(student, draft)}
                          disabled={followUpLoading || savingFollowUpId === student.student_id || !isKKMValid}
                          className="inline-flex items-center gap-2"
                        >
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          {savingFollowUpId === student.student_id ? 'Menyimpan...' : 'Simpan Tindak Lanjut'}
                        </Button>
                      </div>
                    </details>
                  </Card>
                );
              })
                  ) : (
                    <Card className="flex min-h-64 flex-col items-center justify-center p-8 text-center">
                      <Users className="mb-3 h-10 w-10 text-slate-300" aria-hidden="true" />
                      <h3 className="font-semibold text-slate-900">Siswa tidak ditemukan</h3>
                      <p className="mt-1 text-sm text-slate-600">Ubah kata pencarian atau pilih filter lain.</p>
                    </Card>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {activeTab === 'analisis-kelas' && <AnalisisKelasUjian embedded />}

      {/* Tab 2: Rekap Ketercapaian TP (Per Siswa) */}
      {activeTab === 'rekap' && (
        <Card className="p-6">
          <h2 className="text-xl font-semibold mb-4">Rekap Ketercapaian TP Per Siswa</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
            <div>
              <label className="block text-sm font-medium mb-2">Filter Kelas</label>
              <select
                className="w-full p-2 border rounded"
                value={rekapSelectedClass}
                onChange={(e) => {
                  setRekapSelectedClass(e.target.value);
                  setRekapSelectedStudent('');
                  setRekapData(null);
                }}
              >
                <option value="">Semua Kelas...</option>
                {classList.map((cls) => (
                  <option key={cls.id} value={cls.id}>{cls.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium mb-2">Pilih Siswa</label>
              <select
                className="w-full p-2 border rounded"
                value={rekapSelectedStudent}
                onChange={(e) => {
                  setRekapSelectedStudent(e.target.value);
                  setRekapData(null);
                }}
              >
                <option value="">Pilih Siswa...</option>
                {rekapStudents.map((student) => (
                  <option key={student.id} value={student.id}>{student.name} ({student.className})</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium mb-2">Pilih Mata Pelajaran</label>
              <select
                className="w-full p-2 border rounded"
                value={rekapSelectedSubject}
                onChange={(e) => {
                  setRekapSelectedSubject(e.target.value);
                  setRekapData(null);
                }}
              >
                <option value="">Pilih Mapel...</option>
                {subjectList.map((subject) => (
                  <option key={subject} value={subject}>{subject}</option>
                ))}
              </select>
            </div>
          </div>

          <Button
            onClick={loadStudentRekapBySubject}
            disabled={!rekapSelectedStudent || !rekapSelectedSubject || rekapLoading}
            className="w-full"
          >
            {rekapLoading ? 'Memuat Data...' : '🔍 Tampilkan Rekap'}
          </Button>

          {rekapData && (
            <div className="mt-6 space-y-4">
              <div className="border-b pb-3">
                <h3 className="text-2xl font-bold">{rekapData.student?.name}</h3>
                <p className="text-muted-foreground">
                  Mata Pelajaran: <strong>{rekapData.subject}</strong> • Total Ujian: <strong>{rekapData.totalExams}</strong>
                </p>
              </div>

              {rekapData.tpAchievements && rekapData.tpAchievements.length > 0 ? (
                rekapData.tpAchievements.map((tp: any, index: number) => (
                  <div key={tp.tp_id || index} className="border rounded-lg p-5 bg-slate-50 space-y-3">
                    <div className="flex justify-between items-start">
                      <div>
                        <p className="font-semibold text-lg text-gray-800">Tujuan Pembelajaran</p>
                        <p className="text-sm text-gray-600 mt-1">{tp.tp_text}</p>
                      </div>
                      <div className="text-right">
                        <span className="text-2xl font-bold text-primary">{tp.average}%</span>
                        <p className="text-xs text-gray-500">Rata-rata Pencapaian</p>
                      </div>
                    </div>

                    <div className="w-full bg-gray-200 rounded-full h-4 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-500 ${
                          tp.average >= 85 ? 'bg-green-500' :
                          tp.average >= 70 ? 'bg-blue-500' :
                          tp.average >= 50 ? 'bg-yellow-500' : 'bg-red-500'
                        }`}
                        style={{ width: `${tp.average}%` }}
                      />
                    </div>

                    {tp.achievements && tp.achievements.length > 0 && (
                      <div className="pt-2 border-t text-xs space-y-1">
                        <p className="font-medium text-gray-700">Detail Per Ujian:</p>
                        <div className="flex flex-wrap gap-2">
                          {tp.achievements.map((ach: any, idx: number) => (
                            <span key={idx} className="bg-white px-3 py-1 rounded border shadow-sm">
                              {ach.exam_name}: <strong>{ach.percentage}%</strong>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))
              ) : (
                <div className="p-4 text-center text-gray-500 border rounded">
                  Belum ada data nilai tersimpan untuk siswa dan mata pelajaran ini.
                </div>
              )}
            </div>
          )}
        </Card>
      )}

      {/* Tab 3: Rekap Kelas */}
      {activeTab === 'rekap-kelas' && (
        <Card className="p-6">
          <h3 className="text-lg font-semibold mb-4">Rekap Ketercapaian TP Per Kelas</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
            <div>
              <label className="block text-sm font-medium mb-2">Pilih Kelas</label>
              <select
                value={rekapKelasSelectedClass}
                onChange={(e) => setRekapKelasSelectedClass(e.target.value)}
                className="w-full p-2 border rounded-md"
              >
                <option value="">-- Pilih Kelas --</option>
                {classList.map((cls) => (
                  <option key={cls.id} value={cls.id}>{cls.name}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium mb-2">Pilih Mata Pelajaran</label>
              <select
                value={rekapKelasSelectedSubject}
                onChange={(e) => setRekapKelasSelectedSubject(e.target.value)}
                className="w-full p-2 border rounded-md"
              >
                <option value="">-- Pilih Mapel --</option>
                {subjectList.map((subject) => (
                  <option key={subject} value={subject}>{subject}</option>
                ))}
              </select>
            </div>
          </div>

          <Button
            onClick={loadClassRekapBySubject}
            disabled={!rekapKelasSelectedClass || !rekapKelasSelectedSubject || rekapKelasLoading}
            className="w-full"
          >
            {rekapKelasLoading ? 'Memuat...' : '🔍 Tampilkan Rekap Kelas'}
          </Button>

          {rekapKelasData && (
            <div className="mt-6 space-y-4">
              <div className="bg-blue-50 p-4 rounded-lg border border-blue-200 flex justify-between items-center">
                <div>
                  <h4 className="font-bold text-xl text-blue-900">📊 Kelas {rekapKelasData.className}</h4>
                  <p className="text-sm text-blue-700">Mata Pelajaran: {rekapKelasData.subject}</p>
                </div>
                <div className="text-right text-sm text-blue-800">
                  <p>Total Siswa: <strong>{rekapKelasData.totalStudents}</strong></p>
                  <p>Total Ujian: <strong>{rekapKelasData.totalExams}</strong></p>
                </div>
              </div>

              {rekapKelasData.tpAchievements && rekapKelasData.tpAchievements.length > 0 ? (
                rekapKelasData.tpAchievements.map((tp: any, idx: number) => (
                  <div key={idx} className="border rounded-lg p-5 bg-slate-50 space-y-3">
                    <div className="flex justify-between items-start">
                      <div>
                        <p className="font-semibold text-gray-800">Tujuan Pembelajaran</p>
                        <p className="text-sm text-gray-600 mt-1">{tp.tp_text}</p>
                      </div>
                      <div className="text-right">
                        <span className="text-2xl font-bold text-blue-700">{tp.average}%</span>
                        <p className="text-xs text-gray-500">Rata-rata Kelas</p>
                      </div>
                    </div>

                    <div className="w-full bg-gray-200 rounded-full h-4 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-500 ${
                          tp.average >= 85 ? 'bg-green-500' :
                          tp.average >= 70 ? 'bg-blue-500' :
                          tp.average >= 50 ? 'bg-yellow-500' : 'bg-red-500'
                        }`}
                        style={{ width: `${tp.average}%` }}
                      />
                    </div>

                    {tp.distribution && (
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 pt-2 text-xs">
                        <div className="bg-white p-2 border rounded text-center">
                          <span className="text-gray-500">Sangat Berkembang</span>
                          <p className="font-bold text-green-600">{tp.distribution.sangatBerkembang} siswa</p>
                        </div>
                        <div className="bg-white p-2 border rounded text-center">
                          <span className="text-gray-500">Berkembang Sesuai</span>
                          <p className="font-bold text-blue-600">{tp.distribution.berkembangSesuai} siswa</p>
                        </div>
                        <div className="bg-white p-2 border rounded text-center">
                          <span className="text-gray-500">Mulai Berkembang</span>
                          <p className="font-bold text-yellow-600">{tp.distribution.mulaiBerkembang} siswa</p>
                        </div>
                        <div className="bg-white p-2 border rounded text-center">
                          <span className="text-gray-500">Belum Berkembang</span>
                          <p className="font-bold text-red-600">{tp.distribution.belumBerkembang} siswa</p>
                        </div>
                      </div>
                    )}
                  </div>
                ))
              ) : (
                <div className="p-4 text-center text-gray-500 border rounded">
                  Belum ada data nilai tersimpan untuk kelas dan mata pelajaran ini.
                </div>
              )}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}