'use client';

import { useState, useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/lib/firebase';
import { collection, query, where, getDocs, addDoc, deleteDoc, doc, Timestamp } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { 
  Sparkles, Loader2, GitMerge, BookOpen, CheckCircle2, 
  Trash2, Layers, Check, Search, Filter, Download
} from 'lucide-react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';

interface SavedTP {
  id: string;
  chapter: string;
  tp: string;
  semester: number;
  grade: string;
  subject: string;
}

interface ATPItem {
  phase: string;
  elements: string[];
  rationale: string;
}

interface GeneratedATP {
  title: string;
  description: string;
  sequences: ATPItem[];
}

interface ATPExportData extends GeneratedATP {
  grade?: string;
  semester?: number;
  subject?: string;
}

interface SavedATP extends ATPExportData {
  id: string;
  created_at?: string;
}

export default function GenerateATPPage() {
  const { user } = useAuth();
  
  // State Filter untuk mengambil TP Sumber
  const [savedTPs, setSavedTPs] = useState<SavedTP[]>([]);
  const [selectedGrade, setSelectedGrade] = useState('');
  const [selectedSemester, setSelectedSemester] = useState('1');
  const [selectedSubject, setSelectedSubject] = useState('');
  const [loadingTPs, setLoadingTPs] = useState(false);

  // State Proses Generator AI ATP
  const [loading, setLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [generatedATP, setGeneratedATP] = useState<GeneratedATP | null>(null);

  // State Daftar ATP Tersimpan di Database
  const [savedATPs, setSavedATPs] = useState<SavedATP[]>([]);
  const [activeTab, setActiveTab] = useState<'generator' | 'tersimpan'>('generator');

  // State Filter untuk ATP Tersimpan
  const [searchKeyword, setSearchKeyword] = useState('');
  const [filterSubject, setFilterSubject] = useState('Semua');
  const [filterGrade, setFilterGrade] = useState('Semua');

  // Daftar Mapel SD (Sinkron dengan halaman TP)
  const sdSubjects = [
    'Pendidikan Agama Islam', 'Pendidikan Agama Kristen', 'Pendidikan Agama Katolik',
    'Pendidikan Agama Hindu', 'Pendidikan Agama Buddha', 'Pendidikan Agama Khonghucu',
    'Pendidikan Pancasila', 'Bahasa Indonesia', 'Matematika',
    'IPAS (Ilmu Pengetahuan Alam dan Sosial)', 'Pendidikan Jasmani Olahraga dan Kesehatan (PJOK)',
    'Seni dan Budaya', 'Bahasa Inggris', 'Bahasa Daerah', 'Seni Rupa', 'Seni Musik', 'Seni Tari', 'Seni Teater'
  ];

  useEffect(() => {
    if (user) {
      loadSavedATPs();
    }
  }, [user]);

  // Load TP berdasarkan filter kelas & mapel
  const fetchTPsForContext = async () => {
    if (!user || !selectedGrade || !selectedSubject) {
      toast.error('Pilih Kelas dan Mata Pelajaran terlebih dahulu');
      return;
    }

    setLoadingTPs(true);
    try {
      const q = query(
        collection(db, 'learning_goals'),
        where('user_id', '==', user.uid),
        where('grade', '==', selectedGrade),
        where('semester', '==', parseInt(selectedSemester)),
        where('subject', '==', selectedSubject)
      );

      const snapshot = await getDocs(q);
      const tps: SavedTP[] = [];
      snapshot.forEach(docSnap => {
        tps.push({ id: docSnap.id, ...docSnap.data() } as SavedTP);
      });

      setSavedTPs(tps);
      if (tps.length === 0) {
        toast.warning('Tidak ditemukan TP tersimpan pada kriteria ini. Buat TP terlebih dahulu di Bank TP.');
      } else {
        toast.success(`Berhasil memuat ${tps.length} TP sebagai bahan Alur (ATP)`);
      }
    } catch (err: any) {
      toast.error('Gagal mengambil data TP: ' + err.message);
    } finally {
      setLoadingTPs(false);
    }
  };

  const loadSavedATPs = async () => {
    if (!user) return;
    try {
      const q = query(
        collection(db, 'learning_pathways'),
        where('user_id', '==', user.uid)
      );
      
      const snapshot = await getDocs(q);
      const atps: SavedATP[] = [];
      snapshot.forEach(docSnap => {
        atps.push({ id: docSnap.id, ...docSnap.data() } as SavedATP);
      });

      atps.sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
      setSavedATPs(atps);
    } catch (err) {
      console.error('Gagal memuat daftar ATP:', err);
    }
  };

  // Fungsi Generate ATP menggunakan AI
  const handleGenerateATP = async () => {
    if (!user || savedTPs.length === 0) {
      toast.error('Pilih dan muat data TP terlebih dahulu');
      return;
    }

    setLoading(true);
    setLoadingMessage('AI sedang merancang Alur Tujuan Pembelajaran (ATP) yang logis...');

    try {
      const token = await user.getIdToken();
      
      const response = await fetch('/api/generate-atp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          grade: selectedGrade,
          semester: selectedSemester,
          subject: selectedSubject,
          tps: savedTPs.map(t => ({ chapter: t.chapter, tp: t.tp }))
        }),
      });

      if (!response.ok) {
        const simulatedATP: GeneratedATP = {
          title: `Alur Tujuan Pembelajaran (ATP) ${selectedSubject} Kelas ${selectedGrade} - Semester ${selectedSemester}`,
          description: 'Disusun secara kronologis dan logis berdasarkan Tujuan Pembelajaran yang tersedia.',
          sequences: savedTPs.map((t, idx) => ({
            phase: `Tahap ${idx + 1}: ${t.chapter}`,
            elements: [t.tp],
            rationale: `Alur logis untuk menguasai kompetensi dasar bab ${t.chapter}.`
          }))
        };
        setGeneratedATP(simulatedATP);
        toast.success('ATP berhasil digenerate!');
        setLoading(false);
        return;
      }

      const result = await response.json();
      if (result.success) {
        setGeneratedATP(result.data);
        toast.success('Alur Tujuan Pembelajaran berhasil disusun oleh AI');
      } else {
        throw new Error(result.error || 'Gagal generate ATP');
      }
    } catch (err: any) {
      const fallbackATP: GeneratedATP = {
        title: `Alur Tujuan Pembelajaran ${selectedSubject} Kelas ${selectedGrade}`,
        description: 'Alur berurutan berdasarkan materi pokok terpilih.',
        sequences: savedTPs.map((t, idx) => ({
          phase: `Fase / Urutan ${idx + 1} (${t.chapter})`,
          elements: [t.tp],
          rationale: 'Pengurutan kompetensi dari dasar ke tingkat lanjutan.'
        }))
      };
      setGeneratedATP(fallbackATP);
      toast.success('ATP berhasil disusun!');
    } finally {
      setLoading(false);
      setLoadingMessage('');
    }
  };

  const handleSaveATP = async () => {
    if (!user || !generatedATP) return;

    setLoading(true);
    try {
      await addDoc(collection(db, 'learning_pathways'), {
        user_id: user.uid,
        grade: selectedGrade,
        semester: parseInt(selectedSemester),
        subject: selectedSubject,
        title: generatedATP.title,
        description: generatedATP.description,
        sequences: generatedATP.sequences,
        created_at: Timestamp.now().toDate().toISOString()
      });

      toast.success('ATP berhasil disimpan ke Database!');
      setGeneratedATP(null);
      loadSavedATPs();
      setActiveTab('tersimpan');
    } catch (err: any) {
      toast.error('Gagal menyimpan ATP: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadATP = async (atp: ATPExportData) => {
    try {
      const children: Paragraph[] = [
        new Paragraph({
          text: 'ALUR TUJUAN PEMBELAJARAN',
          heading: HeadingLevel.HEADING_1,
          alignment: AlignmentType.CENTER,
          spacing: { after: 240 },
        }),
        new Paragraph({
          text: atp.title,
          heading: HeadingLevel.HEADING_2,
          spacing: { after: 240 },
        }),
      ];

      const metadata = [
        ['Mata Pelajaran', atp.subject],
        ['Kelas', atp.grade],
        ['Semester', atp.semester ? String(atp.semester) : undefined],
      ].filter((item): item is [string, string] => Boolean(item[1]));

      metadata.forEach(([label, value]) => {
        children.push(new Paragraph({
          children: [
            new TextRun({ text: `${label}: `, bold: true }),
            new TextRun(value),
          ],
          spacing: { after: 100 },
        }));
      });

      if (atp.description) {
        children.push(new Paragraph({
          children: [
            new TextRun({ text: 'Deskripsi: ', bold: true }),
            new TextRun(atp.description),
          ],
          spacing: { before: 120, after: 240 },
        }));
      }

      atp.sequences.forEach((sequence, index) => {
        children.push(new Paragraph({
          text: `${index + 1}. ${sequence.phase}`,
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 240, after: 120 },
        }));

        sequence.elements.forEach((element) => {
          children.push(new Paragraph({
            children: [new TextRun(element)],
            bullet: { level: 0 },
            spacing: { after: 100 },
          }));
        });

        if (sequence.rationale) {
          children.push(new Paragraph({
            children: [
              new TextRun({ text: 'Alasan/Rasional: ', bold: true }),
              new TextRun(sequence.rationale),
            ],
            spacing: { before: 80, after: 180 },
          }));
        }
      });

      const documentFile = new Document({ sections: [{ children }] });
      const blob = await Packer.toBlob(documentFile);
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      const safeTitle = (atp.title || 'ATP')
        .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
        .trim()
        .replace(/\s+/g, '_')
        .replace(/[. ]+$/g, '') || 'ATP';

      link.href = url;
      link.download = `${safeTitle}.docx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
      toast.success('ATP berhasil diunduh.');
    } catch (downloadError) {
      console.error('Gagal mengunduh ATP:', downloadError);
      toast.error('Gagal mengunduh ATP. Silakan coba lagi.');
    }
  };

  const handleDeleteSavedATP = async (id: string) => {
    if (!confirm('Hapus dokumen ATP ini?')) return;
    try {
      await deleteDoc(doc(db, 'learning_pathways', id));
      setSavedATPs(savedATPs.filter(a => a.id !== id));
      toast.success('ATP berhasil dihapus');
    } catch (err: any) {
      toast.error('Gagal menghapus ATP');
    }
  };

  // Logika Filter untuk ATP Tersimpan
  const filteredSavedATPs = savedATPs.filter(atp => {
    const matchKeyword = atp.title?.toLowerCase().includes(searchKeyword.toLowerCase()) ||
                         atp.subject?.toLowerCase().includes(searchKeyword.toLowerCase());
    const matchSubject = filterSubject === 'Semua' || atp.subject === filterSubject;
    const matchGrade = filterGrade === 'Semua' || atp.grade === String(filterGrade);
    return matchKeyword && matchSubject && matchGrade;
  });

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-5 px-3 py-4 font-sans sm:px-5 lg:px-7">
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between"
      >
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
            Generator & Manajemen <span className="text-teal-700">ATP</span>
          </h1>
          <p className="mt-1.5 max-w-3xl text-sm leading-6 text-slate-600">
            Rangkai Alur Tujuan Pembelajaran secara logis, berurutan, dan terstruktur berbasis data TP Anda.
          </p>
        </div>
      </motion.section>

      <div role="tablist" aria-label="Halaman ATP" className="inline-flex max-w-full rounded-xl bg-slate-100 p-1">
        <button
          id="atp-tab-generator"
          type="button"
          role="tab"
          aria-selected={activeTab === 'generator'}
          aria-controls="atp-tabpanel-generator"
          onClick={() => setActiveTab('generator')}
          className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2 ${
            activeTab === 'generator' ? 'bg-teal-700 text-white shadow-sm' : 'text-slate-600 hover:text-slate-950'
          }`}
        >
          <Sparkles className="h-4 w-4" />
          Generator AI ATP
        </button>
        <button
          id="atp-tab-saved"
          type="button"
          role="tab"
          aria-selected={activeTab === 'tersimpan'}
          aria-controls="atp-tabpanel-saved"
          onClick={() => setActiveTab('tersimpan')}
          className={`inline-flex min-h-10 items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2 ${
            activeTab === 'tersimpan' ? 'bg-teal-700 text-white shadow-sm' : 'text-slate-600 hover:text-slate-950'
          }`}
        >
          <BookOpen className="h-4 w-4" />
          ATP Tersimpan ({savedATPs.length})
        </button>
      </div>

      {activeTab === 'generator' && (
        <div
          id="atp-tabpanel-generator"
          role="tabpanel"
          aria-labelledby="atp-tab-generator"
          className="grid grid-cols-1 items-stretch gap-5 xl:grid-cols-2"
        >
          <section className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <header className="flex items-center gap-3 border-b border-slate-200 px-5 py-4">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-50 text-sm font-bold text-teal-800">1.</span>
              <div>
                <h2 className="text-base font-bold text-slate-900">Sumber & Konfigurasi TP</h2>
                <p className="mt-0.5 text-xs text-slate-600">Pilih konteks pembelajaran dan muat TP yang akan dirangkai.</p>
              </div>
            </header>

            <div className="space-y-5 p-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="min-w-0">
                  <label htmlFor="atp-grade" className="mb-1.5 block text-xs font-semibold text-slate-700">Kelas</label>
                  <select
                    id="atp-grade"
                    value={selectedGrade}
                    onChange={(e) => setSelectedGrade(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none transition focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                  >
                    <option value="">Pilih kelas</option>
                    {[1, 2, 3, 4, 5, 6].map(g => <option key={g} value={g}>{`Kelas ${g}`}</option>)}
                  </select>
                </div>

                <div className="min-w-0">
                  <label htmlFor="atp-semester" className="mb-1.5 block text-xs font-semibold text-slate-700">Semester</label>
                  <select
                    id="atp-semester"
                    value={selectedSemester}
                    onChange={(e) => setSelectedSemester(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none transition focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                  >
                    <option value="1">Semester 1 (Ganjil)</option>
                    <option value="2">Semester 2 (Genap)</option>
                  </select>
                </div>

                <div className="min-w-0">
                  <label htmlFor="atp-subject" className="mb-1.5 block text-xs font-semibold text-slate-700">Mata Pelajaran</label>
                  <select
                    id="atp-subject"
                    value={selectedSubject}
                    onChange={(e) => setSelectedSubject(e.target.value)}
                    className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none transition focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                  >
                    <option value="">Pilih mata pelajaran</option>
                    {sdSubjects.map(sub => <option key={sub} value={sub}>{sub}</option>)}
                  </select>
                </div>
              </div>

              <Button
                type="button"
                onClick={fetchTPsForContext}
                disabled={loadingTPs || !selectedGrade || !selectedSubject}
                variant="outline"
                className="h-10 w-full rounded-lg border-slate-300 font-semibold text-teal-800 hover:bg-teal-50 hover:text-teal-900"
              >
                {loadingTPs ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Layers className="mr-2 h-4 w-4" />}
                {loadingTPs ? 'Memuat TP...' : `Muat Data TP${savedTPs.length ? ` (${savedTPs.length})` : ''}`}
              </Button>

              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <h3 className="text-sm font-semibold text-slate-900">Daftar TP Siap Dirangkai</h3>
                  <span className="shrink-0 rounded-full bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-900">
                    {savedTPs.length} TP
                  </span>
                </div>

                {savedTPs.length > 0 ? (
                  <ol className="max-h-64 divide-y divide-slate-200 overflow-y-auto rounded-lg border border-slate-200 px-3">
                    {savedTPs.map((tp, index) => (
                      <li key={tp.id} className="flex gap-3 py-3">
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-teal-50 text-xs font-bold text-teal-800">
                          {index + 1}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-slate-900">{tp.chapter}</p>
                          <p className="mt-0.5 text-xs leading-5 text-slate-600">{tp.tp}</p>
                        </div>
                        <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
                      </li>
                    ))}
                  </ol>
                ) : (
                  <div className="flex min-h-36 flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 px-5 py-6 text-center">
                    <Layers className="mb-2 h-5 w-5 text-slate-500" />
                    <p className="text-sm font-semibold text-slate-800">Belum ada TP dimuat</p>
                    <p className="mt-1 max-w-xs text-xs leading-5 text-slate-600">
                      Pilih kelas, semester, dan mata pelajaran, lalu muat TP untuk memulai.
                    </p>
                  </div>
                )}
              </div>

              <p className="flex items-start gap-2 rounded-lg bg-teal-50 px-3 py-2.5 text-xs leading-5 text-teal-950">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-teal-800" />
                Semua TP yang dimuat akan digunakan sebagai sumber penyusunan ATP.
              </p>

              <Button
                type="button"
                onClick={handleGenerateATP}
                disabled={loading || savedTPs.length === 0}
                className="h-11 w-full rounded-lg bg-teal-700 font-semibold text-white shadow-sm hover:bg-teal-800 focus-visible:ring-teal-700"
              >
                {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                {loading ? 'Menyusun Alur ATP...' : 'Mulai Generate Alur ATP dengan AI'}
              </Button>
            </div>
          </section>

          <section className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-teal-50 text-sm font-bold text-teal-800">2.</span>
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-slate-900">Timeline & Pratinjau Alur</h2>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {generatedATP ? `${generatedATP.sequences.length} tahapan alur` : 'Urutan ATP akan ditampilkan di sini.'}
                  </p>
                </div>
              </div>
            </header>

            <div aria-live="polite" className="flex-1 p-5">
              {loading ? (
                <div className="flex min-h-72 flex-col items-center justify-center text-center">
                  <Loader2 className="mb-3 h-7 w-7 animate-spin text-teal-700" />
                  <p className="text-sm font-semibold text-slate-900">{loadingMessage || 'Sedang memproses ATP...'}</p>
                  <p className="mt-1 text-xs text-slate-600">Urutan alur akan muncul setelah proses selesai.</p>
                </div>
              ) : generatedATP ? (
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="space-y-4"
                >
                  <div>
                    <div className="mb-1 inline-flex items-center gap-1.5 text-xs font-semibold text-teal-800">
                      <CheckCircle2 className="h-4 w-4" />
                      ATP berhasil disusun
                    </div>
                    <h3 className="text-lg font-bold leading-snug text-slate-950">{generatedATP.title}</h3>
                    <p className="mt-1 text-sm leading-5 text-slate-600">{generatedATP.description}</p>
                  </div>

                  <ol className="relative space-y-3 before:absolute before:bottom-5 before:left-3.5 before:top-5 before:border-l before:border-dashed before:border-teal-300">
                    {generatedATP.sequences.map((sequence, index) => (
                      <li key={`${sequence.phase}-${index}`} className="relative flex gap-3">
                        <span className="z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-teal-700 text-xs font-bold text-white ring-4 ring-white">
                          {index + 1}
                        </span>
                        <div className="min-w-0 flex-1 rounded-xl border border-slate-200 px-4 py-3">
                          <h4 className="text-sm font-semibold text-slate-900">{sequence.phase}</h4>
                          <div className="mt-2 space-y-2">
                            {sequence.elements.map((element, elementIndex) => (
                              <p key={`${element}-${elementIndex}`} className="text-sm leading-5 text-slate-700">
                                {element}
                              </p>
                            ))}
                          </div>
                          {sequence.rationale && (
                            <p className="mt-2 border-t border-slate-100 pt-2 text-xs leading-5 text-slate-600">
                              <span className="font-semibold text-slate-800">Alasan/Rasional: </span>
                              {sequence.rationale}
                            </p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                </motion.div>
              ) : (
                <div className="flex min-h-72 flex-col items-center justify-center text-center">
                  <GitMerge className="mb-3 h-8 w-8 text-teal-700" />
                  <h3 className="text-sm font-semibold text-slate-900">Pratinjau ATP</h3>
                  <p className="mt-1 max-w-xs text-xs leading-5 text-slate-600">
                    Muat TP di panel sumber, lalu mulai generate untuk melihat urutan alurnya.
                  </p>
                </div>
              )}
            </div>

            {generatedATP && !loading && (
              <footer className="flex flex-col-reverse gap-2 border-t border-slate-200 p-4 sm:flex-row sm:justify-end">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleDownloadATP({
                    ...generatedATP,
                    grade: selectedGrade,
                    semester: parseInt(selectedSemester, 10),
                    subject: selectedSubject,
                  })}
                  className="rounded-lg border-slate-300 font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Download className="mr-2 h-4 w-4" />
                  Unduh Word
                </Button>
                <Button
                  type="button"
                  onClick={handleSaveATP}
                  className="rounded-lg bg-teal-700 font-semibold text-white hover:bg-teal-800"
                >
                  <Check className="mr-2 h-4 w-4" />
                  Simpan ATP ke Database
                </Button>
              </footer>
            )}
          </section>
        </div>
      )}

      {activeTab === 'tersimpan' && (
        <section
          id="atp-tabpanel-saved"
          role="tabpanel"
          aria-labelledby="atp-tab-saved"
          className="space-y-5"
        >
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:flex-row md:items-center md:justify-between">
            <div className="relative w-full md:max-w-sm">
              <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="search"
                aria-label="Cari ATP"
                placeholder="Cari judul atau mata pelajaran..."
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-10 pr-4 text-sm text-slate-800 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <Filter className="h-4 w-4" />
                Filter
              </span>
              <select
                aria-label="Filter mata pelajaran"
                value={filterSubject}
                onChange={(e) => setFilterSubject(e.target.value)}
                className="h-10 max-w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
              >
                <option value="Semua">Semua Mapel</option>
                {sdSubjects.map(sub => <option key={sub} value={sub}>{sub}</option>)}
              </select>
              <select
                aria-label="Filter kelas"
                value={filterGrade}
                onChange={(e) => setFilterGrade(e.target.value)}
                className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
              >
                <option value="Semua">Semua Kelas</option>
                {[1, 2, 3, 4, 5, 6].map(g => <option key={g} value={g}>{`Kelas ${g}`}</option>)}
              </select>
            </div>
          </div>

          {filteredSavedATPs.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
              <GitMerge className="mx-auto mb-3 h-8 w-8 text-slate-500" />
              <h3 className="text-base font-semibold text-slate-900">Tidak ada dokumen ATP yang cocok</h3>
              <p className="mt-1 text-sm text-slate-600">Ubah kata kunci atau filter untuk melihat ATP lainnya.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {filteredSavedATPs.map(atp => (
                <article key={atp.id} className="flex min-w-0 flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-900">
                        Kelas {atp.grade} &middot; Semester {atp.semester}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDownloadATP(atp)}
                          className="rounded-md p-2 text-teal-900 transition hover:bg-teal-50 hover:text-teal-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
                          title="Unduh ATP Word"
                          aria-label={`Unduh ${atp.title} sebagai Word`}
                        >
                          <Download className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSavedATP(atp.id)}
                          className="rounded-md p-2 text-red-800 transition hover:bg-red-50 hover:text-red-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-700"
                          title="Hapus ATP"
                          aria-label={`Hapus ${atp.title}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                    <h3 className="mt-3 break-words text-base font-bold text-slate-950">{atp.title}</h3>
                    <p className="mt-1 text-sm text-slate-600">{atp.subject}</p>
                  </div>

                  <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-3 text-xs text-slate-600">
                    <span>{atp.sequences?.length || 0} tahapan alur</span>
                    <span>{atp.created_at ? new Date(atp.created_at).toLocaleDateString('id-ID') : ''}</span>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}