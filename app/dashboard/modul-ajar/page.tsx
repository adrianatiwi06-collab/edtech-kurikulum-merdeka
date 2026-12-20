'use client';
import { generateModulAjarAction } from './actions';
import { useState, useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { db } from '@/lib/firebase';
import { collection, query, where, getDocs, addDoc, deleteDoc, doc, Timestamp } from 'firebase/firestore';
import { Button } from '@/components/ui/button';
import { 
  Sparkles, Loader2, CheckCircle2, 
  Trash2, Search, Filter, FileText, Download, ChevronDown
} from 'lucide-react';
import { motion } from 'framer-motion';
import { toast } from 'sonner';


/**
 * Mengubah Markdown hasil AI menjadi HTML terstruktur untuk preview dan Word.
 * HTML mentah di-escape terlebih dahulu agar konten AI tidak menyisipkan markup/script.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInlineMarkdown(value: string): string {
  // Beberapa respons AI menyisipkan <br> di dalam sel tabel Markdown.
  return value.split(/<br\s*\/?\s*>/i).map((part) => {
    let text = escapeHtml(part);
    text = text.replace(/`([^`]+)`/g, '<code>$1</code>');
    text = text.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    text = text.replace(/__(.+?)__/g, '<strong>$1</strong>');
    text = text.replace(/(?<!\*)\*([^*\n]+)\*(?!\*)/g, '<em>$1</em>');
    text = text.replace(/(?<!_)_([^_\n]+)_(?!_)/g, '<em>$1</em>');
    return text;
  }).join('<br/>');
}
/** Gaya tabel disisipkan inline karena Word mengabaikan sebagian CSS berbasis class. */
const TABLE_STYLE = 'width:100%;border-collapse:collapse;border:1px solid #444444;margin:6pt 0 12pt;';
const TH_STYLE = 'border:1px solid #444444;padding:4pt 6pt;background:#F2DCDB;font-weight:bold;text-align:center;vertical-align:middle;';
const TD_STYLE = 'border:1px solid #444444;padding:4pt 6pt;vertical-align:top;text-align:left;';

/**
 * Membersihkan Markdown AI sebelum diubah ke HTML:
 * - membuang judul/subjudul sebelum heading "## " pertama (diganti halaman sampul),
 * - membuang blok pengesahan/tanda tangan buatan AI (aplikasi menambah tanda tangan sendiri),
 * - membuang garis pemisah "---".
 */
function prepareModulMarkdown(markdown: string): string {
  let lines = (markdown || '').replace(/\r\n?/g, '\n').split('\n');

  const firstH2 = lines.findIndex(l => /^\s*##\s+/.test(l));
  if (firstH2 > 0) lines = lines.slice(firstH2);

  const sigIdx = lines.findIndex((l, i) =>
    i > lines.length - 30 &&
    !l.trim().startsWith('|') &&
    /^\W*(Disahkan|Mengetahui|Kepala\s+(Sekolah|SD))/i.test(l.trim())
  );
  if (sigIdx > 0) lines = lines.slice(0, sigIdx);

  return lines
    .filter(l => !/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(l))
    // buang sisa "---" yang menempel di akhir kalimat (kecuali baris tabel)
    .map(l => (l.trim().startsWith('|') ? l : l.replace(/(\S)\s*-{3,}\s*$/, '$1')))
    .join('\n');
}

function markdownToHtml(markdown: string): string {
  const lines = (markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const output: string[] = [];
  let paragraph: string[] = [];
  const listStack: { type: 'ul' | 'ol'; indent: number }[] = [];
  let tableRows: string[][] = [];
  let inCodeBlock = false;
  let codeLines: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      output.push(`<p>${paragraph.map(renderInlineMarkdown).join('<br/>')}</p>`);
      paragraph = [];
    }
  };
  const closeList = () => {
    while (listStack.length) output.push(`</${listStack.pop()!.type}>`);
  };
  const splitRow = (line: string) =>
    line.trim().slice(1, -1).split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').trim());

  const flushTable = () => {
    if (!tableRows.length) return;
    const rows = tableRows.filter(row => !row.every(cell => /^:?-{3,}:?$/.test(cell.replace(/\s/g, ''))));
    if (rows.length) {
      const header = rows[0];
      const body = rows.slice(1);
      output.push(
        `<table class="md-table" border="1" cellspacing="0" cellpadding="5" style="${TABLE_STYLE}"><thead><tr>` +
        header.map(cell => `<th style="${TH_STYLE}">${renderInlineMarkdown(cell)}</th>`).join('') +
        '</tr></thead><tbody>' +
        body.map(row => '<tr>' + header.map((_, i) =>
          `<td style="${TD_STYLE}">${renderInlineMarkdown(row[i] ?? '')}</td>`
        ).join('') + '</tr>').join('') +
        '</tbody></table>');
    }
    tableRows = [];
  };
  const isTableLine = (line: string) => line.trim().startsWith('|') && line.trim().endsWith('|');

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (/^```/.test(trimmed)) {
      flushParagraph(); closeList(); flushTable();
      if (inCodeBlock) {
        output.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
        codeLines = [];
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      continue;
    }
    if (inCodeBlock) {
      codeLines.push(raw);
      continue;
    }

    if (isTableLine(raw)) {
      flushParagraph(); closeList();
      tableRows.push(splitRow(raw));
      continue;
    } else {
      flushTable();
    }

    if (!trimmed) {
      flushParagraph(); closeList();
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      flushParagraph(); closeList();
      const level = Math.min(heading[1].length, 5);
      output.push(`<h${level}>${renderInlineMarkdown(heading[2])}</h${level}>`);
      continue;
    }

    if (/^([-*_])(?:\s*\1){2,}\s*$/.test(trimmed)) {
      flushParagraph(); closeList();
      continue;
    }

    // Daftar bertingkat (indentasi) untuk bullet maupun numbering
    const listItem = raw.match(/^(\s*)([-*+]|\d+[.)])\s+(.+)$/);
    if (listItem) {
      flushParagraph();
      const indent = listItem[1].replace(/\t/g, '    ').length;
      const type: 'ul' | 'ol' = /\d/.test(listItem[2]) ? 'ol' : 'ul';
      while (listStack.length && indent < listStack[listStack.length - 1].indent) {
        output.push(`</${listStack.pop()!.type}>`);
      }
      const top = listStack[listStack.length - 1];
      if (!top || indent > top.indent) {
        listStack.push({ type, indent });
        output.push(`<${type}>`);
      } else if (top.type !== type) {
        output.push(`</${listStack.pop()!.type}>`);
        listStack.push({ type, indent });
        output.push(`<${type}>`);
      }
      output.push(`<li>${renderInlineMarkdown(listItem[3])}</li>`);
      continue;
    }

    const quote = trimmed.match(/^>\s?(.*)$/);
    if (quote) {
      flushParagraph(); closeList();
      output.push(`<blockquote>${renderInlineMarkdown(quote[1])}</blockquote>`);
      continue;
    }

    closeList();
    paragraph.push(trimmed);
  }

  if (inCodeBlock) output.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
  flushParagraph();
  closeList();
  flushTable();
  return output.join('\n');
}

interface SavedTP {
  id: string;
  chapter: string;
  tp: string;
  semester: number;
  grade: string;
  subject: string;
}

export default function ModulAjarPage() {
  const { user } = useAuth();
  
  // Tab State
  const [activeTab, setActiveTab] = useState<'generator' | 'tersimpan'>('generator');
  
  // State Sumber TP dari Database
  const [savedTPs, setSavedTPs] = useState<SavedTP[]>([]);
  const [selectedTPIds, setSelectedTPIds] = useState<string[]>([]);

  // Form State sesuai Gambar UI
  const [namaSekolah, setNamaSekolah] = useState('SD Negeri Nusawangkal 02');
  const [namaKepalaSekolah, setNamaKepalaSekolah] = useState('Painem,S.Pd.SD.');
  const [nipKepalaSekolah, setNipKepalaSekolah] = useState('198507242009032008');
  const [namaGuru, setNamaGuru] = useState('Gara Nuradin, S.Pd.SD.');
  const [nipGuru, setNipGuru] = useState('198207142022211006');
  
  const [mataPelajaran, setMataPelajaran] = useState('Matematika');
  const [kelas, setKelas] = useState('2');
  const [fase, setFase] = useState('A');
  const [semester, setSemester] = useState('1 (Ganjil)');
  const [tahunPelajaran, setTahunPelajaran] = useState('2026/2027');
  const [alokasiWaktu, setAlokasiWaktu] = useState('8 JP (4 kali pertemuan)');
  const [kota, setKota] = useState('Nusawangkal');
  const [tanggalPembuatan, setTanggalPembuatan] = useState('20 Oktober 2026');

  // Detail RPP
  const [materiPokok, setMateriPokok] = useState('Ayo Membilang Sampai Dengan 50');
  const [modelPembelajaran, setModelPembelajaran] = useState('Problem Based Learning');

  // Dimensi Profil Lulusan
  const [dimensi, setDimensi] = useState({
    keimanan: true,
    kewargaan: true,
    penalaranKritis: true,
    kreativitas: true,
    kolaborasi: true,
    kemandirian: true,
    kesehatan: true,
    komunikasi: true
  });

  // Generator & Database Tersimpan
  const [loading, setLoading] = useState(false);
  const [loadingMessage, setLoadingMessage] = useState('');
  const [generatedModul, setGeneratedModul] = useState<any | null>(null);
  const [savedModules, setSavedModules] = useState<any[]>([]);
  const [searchKeyword, setSearchKeyword] = useState('');
  const [tabFilterSubject, setTabFilterSubject] = useState('Semua');

  const sdSubjects = [
    'Pendidikan Agama Islam', 'Pendidikan Pancasila', 'Bahasa Indonesia', 'Matematika',
    'Ilmu Pengetahuan Alam', 'IPAS (Ilmu Pengetahuan Alam dan Sosial)', 
    'Pendidikan Jasmani Olahraga dan Kesehatan (PJOK)', 'Seni Rupa', 'Bahasa Inggris', 'Bahasa Daerah'
  ];

  const dimensionOptions: { key: keyof typeof dimensi; label: string }[] = [
    { key: 'keimanan', label: 'Keimanan & Ketakwaan' },
    { key: 'kewargaan', label: 'Kewargaan' },
    { key: 'penalaranKritis', label: 'Penalaran Kritis' },
    { key: 'kreativitas', label: 'Kreativitas' },
    { key: 'kolaborasi', label: 'Kolaborasi' },
    { key: 'kemandirian', label: 'Kemandirian' },
    { key: 'kesehatan', label: 'Kesehatan' },
    { key: 'komunikasi', label: 'Komunikasi' },
  ];

  useEffect(() => {
    if (user) {
      loadSourceData();
      loadSavedModules();
    }
  }, [user]);

  const loadSourceData = async () => {
    if (!user) return;
    try {
      const qTP = query(collection(db, 'learning_goals'), where('user_id', '==', user.uid));
      const snapTP = await getDocs(qTP);
      const tps: SavedTP[] = [];
      snapTP.forEach(d => tps.push({ id: d.id, ...d.data() } as SavedTP));
      setSavedTPs(tps);
    } catch (err) {
      console.error('Gagal memuat sumber data TP:', err);
    }
  };

  const loadSavedModules = async () => {
    if (!user) return;
    try {
      const q = query(collection(db, 'learning_modules'), where('user_id', '==', user.uid));
      const snapshot = await getDocs(q);
      const mods: any[] = [];
      snapshot.forEach(d => mods.push({ id: d.id, ...d.data() }));
      mods.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      setSavedModules(mods);
    } catch (err) {
      console.error('Gagal memuat Modul Ajar:', err);
    }
  };

  // Filter TP berdasarkan Mata Pelajaran yang dipilih di dropdown form
  const filteredTPs = savedTPs.filter(tp => 
    !mataPelajaran || tp.subject?.toLowerCase().trim() === mataPelajaran.toLowerCase().trim()
  );

  const toggleCheckboxTP = (id: string) => {
    setSelectedTPIds(prev => 
      prev.includes(id) ? prev.filter(item => item !== id) : [...prev, id]
    );
  };

  const toggleDimensi = (key: keyof typeof dimensi) => {
    setDimensi(prev => ({ ...prev, [key]: !prev[key] }));
  };

  // 1. HANDLE GENERATE DENGAN PROMPT INDUK
  const handleGenerate = async () => {
    if (selectedTPIds.length === 0) {
      toast.error('Pilih/centang minimal satu Tujuan Pembelajaran (TP) terlebih dahulu!');
      return;
    }
    if (!materiPokok.trim()) {
      toast.error('Materi pokok tidak boleh kosong!');
      return;
    }

    setLoading(true);
    setLoadingMessage('AI sedang menyusun Modul Ajar Pembelajaran Mendalam (Deep Learning)...');

    try {
      const selectedTPTexts = filteredTPs
        .filter(tp => selectedTPIds.includes(tp.id))
        .map(tp => `- ${tp.tp}`)
        .join('\n');

      const selectedDimensiList = Object.entries(dimensi)
        .filter(([_, value]) => value)
        .map(([key, _]) => key)
        .join(', ');

      // PROMPT INDUK PEMBUATAN MODUL AJAR PEMBELAJARAN MENDALAM (DEEP LEARNING)
      const aiPrompt = `
Bertindaklah sebagai ahli pengembangan kurikulum pendidikan Indonesia, perancang pembelajaran, praktisi Pembelajaran Mendalam (Deep Learning), ahli asesmen pendidikan, dan penyusun perangkat ajar profesional.

Tugasmu adalah menyusun **Modul Ajar/Rencana Pembelajaran Mendalam yang lengkap, akurat, kontekstual, berdiferensiasi, sesuai regulasi yang berlaku pada tahun 2026, dan siap digunakan guru dalam pembelajaran nyata**.

Gunakan data berikut sebagai dasar penyusunan modul:
- Nama satuan pendidikan: ${namaSekolah}
- Nama guru/penyusun: ${namaGuru}
- NIP/NUPTK: ${nipGuru || '[PERLU DIISI GURU]'}
- Jenjang pendidikan: SD
- Mata pelajaran: ${mataPelajaran}
- Fase: ${fase}
- Kelas: ${kelas}
- Semester: ${semester}
- Tahun pelajaran: ${tahunPelajaran}
- Materi pokok/bab: ${materiPokok}
- Alokasi waktu: ${alokasiWaktu}
- Model Pembelajaran: ${modelPembelajaran}
- Tujuan Pembelajaran (TP): 
${selectedTPTexts}
- Dimensi Profil Lulusan: ${selectedDimensiList}

ATURAN FORMAT (WAJIB, karena hasilnya langsung diekspor ke dokumen Word):
- JANGAN menulis judul dokumen, subjudul, nama sekolah/tahun di bagian atas, dan JANGAN menulis blok pengesahan/tanda tangan di akhir. Aplikasi menambahkannya sendiri. Mulai langsung dari "## INFORMASI UMUM".
- Gunakan HANYA heading: "## " untuk bagian utama (huruf kapital), "### " untuk sub-bagian bernomor huruf (A., B., ...), dan "#### " untuk sub-sub-bagian.
- Sajikan isi dalam TABEL Markdown (baris pemisah |---|---|), setiap baris tabel harus ditulis dalam SATU baris teks dengan jumlah kolom sama dengan header. Jangan menulis karakter "|" di dalam isi sel. Untuk baris baru di dalam sel gunakan <br>.
- Dilarang memakai blok kode (tanda backtick tiga kali), diagram ASCII/panah, emoji, garis pemisah "---", dan HTML selain <br>.
- Gunakan **tebal** seperlunya. Daftar memakai "- " atau "1. ". Jangan membuat bullet satu per satu terpisah jika sebenarnya satu kelompok.
- Gunakan bahasa Indonesia baku, konkret, dan siap pakai di kelas. Hindari kalimat pembuka/penutup basa-basi.

STRUKTUR MODUL (ikuti urutan dan nama bagian persis seperti berikut):

## INFORMASI UMUM
### A. Identitas Modul
Tabel 2 kolom (Komponen | Keterangan) berisi baris: Nama Penyusun, Satuan Pendidikan, Tahun Ajaran, Mata Pelajaran, Kelas / Fase, Bab / Topik Spesifik, Alokasi Waktu, Model Pembelajaran, Acuan Regulasi (sebutkan regulasi dan CP yang benar-benar berlaku; tulis "[PERLU DIVERIFIKASI GURU]" bila tidak yakin).
### B. Identifikasi Murid (Kompetensi Awal)
Tabel 2 kolom (Kategori | Deskripsi): Pengetahuan Awal, Minat, Kebutuhan Belajar, serta Kesiapan (kelompok kesiapan rendah/sedang/tinggi dan strategi masing-masing; jangan mengarang jumlah siswa).
### C. Karakteristik Materi dan Sarana Prasarana
Tabel 2 kolom (Komponen | Deskripsi): Konsep Kunci, Kaitan dengan Kehidupan Sehari-hari, Sarana dan Prasarana, Media dan Alat Peraga.
### D. Dimensi Profil Lulusan
Tabel 2 kolom (Dimensi | Elemen yang Dikembangkan) hanya untuk dimensi yang dipilih, dengan penjelasan konkret pada kegiatan bab ini.

## E. DESAIN PEMBELAJARAN
Tabel 2 kolom (Komponen | Deskripsi): Capaian Pembelajaran, Tujuan Pembelajaran Bab Ini (daftar bernomor, kalimat operasional), Lintas Disiplin Ilmu, Praktik Pedagogis (Pendekatan Deep Learning, model, masalah/topik utama, prinsip Berkesadaran-Bermakna-Menggembirakan), Pemanfaatan Digital, Kemitraan Pembelajaran, Lingkungan Pembelajaran.

## F. PENGALAMAN BELAJAR (RINCIAN PER PERTEMUAN)
Untuk SETIAP pertemuan sesuai alokasi waktu, tulis "### Pertemuan N: <judul pertemuan>" lalu satu tabel 2 kolom (Tahapan | Deskripsi Kegiatan (Berpusat pada Siswa)) dengan tepat tiga baris: "Kegiatan Awal (X Menit)", "Kegiatan Inti (X Menit)", "Kegiatan Penutup (X Menit)". Isi sel menguraikan langkah guru dan siswa secara runtut memakai <br> antarlangkah, memuat sintaks model pembelajaran, aktivitas konkret, pertanyaan pemantik, dan unsur Mindful/Meaningful/Joyful.

## G. ASESMEN
### Matriks Keterlacakan CP - TP - Asesmen
Tabel (Tujuan Pembelajaran | Indikator | Bentuk Asesmen | Pertemuan).
### Asesmen Diagnostik (Awal Bab)
Uraian singkat dan contoh pertanyaan.
### Asesmen Formatif (Selama Proses)
#### 1. Lembar Kerja Peserta Didik (LKPD)
LKPD lengkap siap cetak (identitas "Nama: ....", petunjuk, soal/tugas bernomor, ruang jawaban berupa titik-titik).
#### 2. Kisi-kisi dan Kunci Jawaban
Tabel kisi-kisi (No | Tujuan Pembelajaran | Indikator | Bentuk Soal | No. Soal) dan kunci jawaban untuk semua soal LKPD.
#### 3. Rubrik Penilaian Asesmen Formatif
Tabel rubrik (Kriteria Penilaian | Skor 1 (Kurang) | Skor 2 (Cukup) | Skor 3 (Baik)), total skor maksimal, dan keterangan tindak lanjut berdasarkan rentang skor.
### Asesmen Sumatif (Akhir Bab)
Proyek atau tes akhir beserta kriteria penilaiannya.

## H. PENGAYAAN DAN REMEDIAL
Daftar: Pengayaan, Remedial, dan Dukungan Inklusif/Diferensiasi.

## I. REFLEKSI PENDIDIK DAN PESERTA DIDIK
### Refleksi Peserta Didik
Daftar pertanyaan refleksi sederhana sesuai usia.
### Refleksi Pendidik
Daftar pertanyaan refleksi.

## J. BAHAN BACAAN, GLOSARIUM, DAN DAFTAR PUSTAKA
Bahan bacaan/media, glosarium (istilah: pengertian), dan daftar pustaka. Jangan menambahkan tabel daftar periksa kualitas atau blok tanda tangan.
      `;

      const result = await generateModulAjarAction(aiPrompt);

      if (!result.success || !result.data) {
        throw new Error(result.error || 'Server AI tidak memberikan respons.');
      }

      const modulData = {
        title: `Modul Ajar ${mataPelajaran} - ${materiPokok}`,
        school: namaSekolah,
        headmaster: namaKepalaSekolah,
        headmasterNip: nipKepalaSekolah,
        teacher: namaGuru,
        teacherNip: nipGuru,
        subject: mataPelajaran,
        grade: kelas,
        fase: fase,
        semester: semester,
        academicYear: tahunPelajaran,
        alokasi: alokasiWaktu,
        city: kota,
        date: tanggalPembuatan,
        materi: materiPokok,
        model: modelPembelajaran,
        tujuan: selectedTPTexts,
        dimensi: dimensi,
        konten_ai: result.data, // Menyimpan teks utuh hasil Prompt Induk AI
        created_at: new Date().toISOString()
      };

      setGeneratedModul(modulData);
      toast.success('Modul Ajar Deep Learning berhasil dibuat!');
    } catch (err: any) {
      toast.error('Gagal generate: ' + err.message);
      console.error("AI Generation Error:", err);
    } finally {
      setLoading(false);
      setLoadingMessage('');
    }
  };

  const handleSaveModule = async () => {
    if (!user || !generatedModul) return;
    setLoading(true);
    try {
      await addDoc(collection(db, 'learning_modules'), {
        user_id: user.uid,
        ...generatedModul
      });
      toast.success('Modul Ajar berhasil disimpan!');
      loadSavedModules();
      setActiveTab('tersimpan');
    } catch (err: any) {
      toast.error('Gagal menyimpan: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  // 2. EXPORT WORD: render Markdown secara utuh (heading, tabel, daftar, bold, dll.)
  const handleExportWord = (modul: any) => {
    if (!modul || !modul.konten_ai) {
      toast.error('Konten modul kosong.');
      return;
    }

    const dynamicHtmlBody = markdownToHtml(prepareModulMarkdown(modul.konten_ai));
    const safe = (value: unknown) => escapeHtml(String(value ?? ''));
    const htmlContent = `
      <!DOCTYPE html>
      <html xmlns:o="urn:schemas-microsoft-com:office:office"
            xmlns:w="urn:schemas-microsoft-com:office:word"
            xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta charset="utf-8"/>
        <meta name="ProgId" content="Word.Document"/>
        <meta name="Generator" content="Modul Ajar Generator"/>
        <title>${safe(modul.title)}</title>
        <style>
          @page { size: A4; margin: 2cm 2cm 2cm 2.5cm; }
          body { font-family: "Times New Roman", serif; font-size: 11pt; line-height: 1.3; color: #111; }
          h1 { font-size: 16pt; text-align: center; margin: 14pt 0 8pt; page-break-after: avoid; }
          h2 { font-size: 12pt; font-weight: bold; margin: 18pt 0 8pt; padding: 4pt 6pt; background: #9B1C1C; color: #FFFFFF; page-break-after: avoid; }
          h3 { font-size: 11.5pt; font-weight: bold; margin: 12pt 0 5pt; page-break-after: avoid; }
          h4 { font-size: 11pt; font-weight: bold; margin: 10pt 0 4pt; page-break-after: avoid; }
          h5 { font-size: 11pt; font-weight: bold; font-style: italic; margin: 8pt 0 4pt; page-break-after: avoid; }
          p { margin: 0 0 6pt; text-align: left; }
          ul, ol { margin: 3pt 0 8pt; padding-left: 22pt; }
          li { margin: 0 0 3pt; text-align: left; }
          td p, th p { margin: 0 0 3pt; }
          tr { page-break-inside: avoid; }
          blockquote { margin: 8pt 18pt; padding-left: 10pt; border-left: 2px solid #888; color: #333; }
          pre { white-space: pre-wrap; font-family: "Courier New", monospace; font-size: 9pt; }
          code { font-family: "Courier New", monospace; font-size: 9pt; }
          .cover-title { text-align: center; font-size: 16pt; font-weight: bold; margin: 6pt 0 4pt; }
          .cover-subtitle { text-align: center; font-size: 11.5pt; font-weight: bold; margin: 0 0 4pt; }
          .cover-meta { text-align: center; font-size: 10.5pt; margin: 0 0 14pt; }
          .signature { width: 100%; border-collapse: collapse; margin-top: 30pt; page-break-inside: avoid; }
          .signature td { width: 50%; border: none; text-align: center; vertical-align: top; padding: 5pt; }
          .signature-space { height: 55pt; }
        </style>
      </head>
      <body>
        <p class="cover-title">MODUL AJAR ${safe(String(modul.subject || '').toUpperCase())}</p>
        <p class="cover-subtitle">Bab: ${safe(modul.materi)}</p>
        <p class="cover-meta">Kelas ${safe(modul.grade)} / Fase ${safe(modul.fase)} &nbsp;|&nbsp; ${safe(modul.school)} &nbsp;|&nbsp; Tahun Pelajaran ${safe(modul.academicYear)}</p>
        ${dynamicHtmlBody}
        <table class="signature">
          <tr>
            <td>Mengetahui,<br/>Kepala Sekolah<div class="signature-space"></div><strong>${safe(modul.headmaster)}</strong><br/>NIP. ${safe(modul.headmasterNip)}</td>
            <td>${safe(modul.city)}, ${safe(modul.date)}<br/>Guru Mata Pelajaran<div class="signature-space"></div><strong>${safe(modul.teacher)}</strong><br/>NIP. ${safe(modul.teacherNip)}</td>
          </tr>
        </table>
      </body>
      </html>
    `;

    const blob = new Blob(['\ufeff', htmlContent], { type: 'application/msword;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${String(modul.title || 'Modul_Ajar').replace(/[^\w\-]+/g, '_')}.doc`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success('Dokumen Word berhasil diunduh dengan format heading, daftar, dan tabel.');
  };

  const handleDeleteModule = async (id: string) => {
    if (!confirm('Hapus Modul Ajar ini?')) return;
    try {
      await deleteDoc(doc(db, 'learning_modules', id));
      setSavedModules(savedModules.filter(m => m.id !== id));
      toast.success('Berhasil dihapus');
    } catch (err) {
      toast.error('Gagal menghapus');
    }
  };

  const filteredModules = savedModules.filter(mod => {
    const matchKey = mod.title?.toLowerCase().includes(searchKeyword.toLowerCase()) ||
                     mod.subject?.toLowerCase().includes(searchKeyword.toLowerCase());
    const matchSub = tabFilterSubject === 'Semua' || mod.subject === tabFilterSubject;
    return matchKey && matchSub;
  });

  const completenessChecks = [
    namaSekolah.trim(),
    namaKepalaSekolah.trim(),
    namaGuru.trim(),
    mataPelajaran,
    kelas.trim(),
    fase.trim(),
    semester.trim(),
    tahunPelajaran.trim(),
    alokasiWaktu.trim(),
    materiPokok.trim(),
    modelPembelajaran,
    selectedTPIds.length > 0,
    Object.values(dimensi).some(Boolean),
  ];
  const completenessPercent = Math.round(
    completenessChecks.filter(Boolean).length / completenessChecks.length * 100
  );
  const selectedDimensions = dimensionOptions.filter(({ key }) => dimensi[key]);

  return (
    <div className="mx-auto w-full max-w-[1600px] space-y-5 px-3 py-4 font-sans sm:px-5 lg:px-7">
      <motion.section
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between"
      >
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">
            Generator Modul Ajar <span className="text-teal-700">Deep Learning</span>
          </h1>
          <p className="mt-1.5 max-w-3xl text-sm leading-6 text-slate-600">
            Rancang Modul Ajar Kurikulum Merdeka yang sesuai dengan tujuan dan kebutuhan belajar siswa.
          </p>
        </div>
      </motion.section>

      <div role="tablist" aria-label="Halaman Modul Ajar" className="inline-flex max-w-full rounded-xl bg-slate-100 p-1">
        <button
          id="modul-tab-generator"
          type="button"
          role="tab"
          aria-selected={activeTab === 'generator'}
          aria-controls="modul-tabpanel-generator"
          onClick={() => setActiveTab('generator')}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
            event.preventDefault();
            const nextTab = activeTab === 'generator' ? 'tersimpan' : 'generator';
            setActiveTab(nextTab);
            document.getElementById(nextTab === 'generator' ? 'modul-tab-generator' : 'modul-tab-saved')?.focus();
          }}
          className={`min-h-10 rounded-lg px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2 ${
            activeTab === 'generator' ? 'bg-teal-700 text-white shadow-sm' : 'text-slate-700 hover:text-slate-950'
          }`}
        >
          Buat Modul Ajar
        </button>
        <button
          id="modul-tab-saved"
          type="button"
          role="tab"
          aria-selected={activeTab === 'tersimpan'}
          aria-controls="modul-tabpanel-saved"
          onClick={() => setActiveTab('tersimpan')}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
            event.preventDefault();
            const nextTab = activeTab === 'generator' ? 'tersimpan' : 'generator';
            setActiveTab(nextTab);
            document.getElementById(nextTab === 'generator' ? 'modul-tab-generator' : 'modul-tab-saved')?.focus();
          }}
          className={`min-h-10 rounded-lg px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-2 ${
            activeTab === 'tersimpan' ? 'bg-teal-700 text-white shadow-sm' : 'text-slate-700 hover:text-slate-950'
          }`}
        >
          Modul Tersimpan ({savedModules.length})
        </button>
      </div>

      {activeTab === 'generator' && (
        <div
          id="modul-tabpanel-generator"
          role="tabpanel"
          aria-labelledby="modul-tab-generator"
          className="grid grid-cols-1 items-start gap-4 xl:grid-cols-12"
        >
          <section className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm xl:col-span-4">
            <header className="border-b border-slate-200 px-4 py-3.5">
              <h2 className="text-sm font-bold text-slate-900">Konfigurasi Modul Ajar</h2>
            </header>

            <div className="space-y-3 p-3">
              <details open className="rounded-lg border border-slate-200">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 text-sm font-semibold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-700">
                  <span>1. Identitas & Sekolah</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
                </summary>
                <div className="space-y-3 border-t border-slate-200 p-3">
                  <div>
                    <label htmlFor="modul-school" className="mb-1 block text-xs font-medium text-slate-700">Nama Sekolah</label>
                    <input
                      id="modul-school"
                      type="text"
                      value={namaSekolah}
                      onChange={(e) => setNamaSekolah(e.target.value)}
                      className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="modul-subject" className="mb-1 block text-xs font-medium text-slate-700">Mata Pelajaran</label>
                      <select
                        id="modul-subject"
                        value={mataPelajaran}
                        onChange={(e) => {
                          setMataPelajaran(e.target.value);
                          setSelectedTPIds([]);
                        }}
                        className="h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                      >
                        {sdSubjects.map(sub => <option key={sub} value={sub}>{sub}</option>)}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="modul-grade" className="mb-1 block text-xs font-medium text-slate-700">Kelas</label>
                      <input
                        id="modul-grade"
                        type="text"
                        value={kelas}
                        onChange={(e) => setKelas(e.target.value)}
                        className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="modul-phase" className="mb-1 block text-xs font-medium text-slate-700">Fase</label>
                      <input
                        id="modul-phase"
                        type="text"
                        value={fase}
                        onChange={(e) => setFase(e.target.value)}
                        className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="modul-semester" className="mb-1 block text-xs font-medium text-slate-700">Semester</label>
                      <input
                        id="modul-semester"
                        type="text"
                        value={semester}
                        onChange={(e) => setSemester(e.target.value)}
                        className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="modul-year" className="mb-1 block text-xs font-medium text-slate-700">Tahun Pelajaran</label>
                    <input
                      id="modul-year"
                      type="text"
                      value={tahunPelajaran}
                      onChange={(e) => setTahunPelajaran(e.target.value)}
                      className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="modul-allocation" className="mb-1 block text-xs font-medium text-slate-700">Alokasi Waktu</label>
                      <input
                        id="modul-allocation"
                        type="text"
                        value={alokasiWaktu}
                        onChange={(e) => setAlokasiWaktu(e.target.value)}
                        className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="modul-date" className="mb-1 block text-xs font-medium text-slate-700">Tanggal Pembuatan</label>
                      <input
                        id="modul-date"
                        type="text"
                        value={tanggalPembuatan}
                        onChange={(e) => setTanggalPembuatan(e.target.value)}
                        className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="modul-city" className="mb-1 block text-xs font-medium text-slate-700">Kota</label>
                    <input
                      id="modul-city"
                      type="text"
                      value={kota}
                      onChange={(e) => setKota(e.target.value)}
                      className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                    />
                  </div>

                  <details className="rounded-md border border-slate-200">
                    <summary className="cursor-pointer px-2.5 py-2 text-xs font-semibold text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-700">
                      Identitas pengesahan
                    </summary>
                    <div className="grid grid-cols-1 gap-2 border-t border-slate-200 p-2.5 sm:grid-cols-2">
                      <div>
                        <label htmlFor="modul-headmaster" className="mb-1 block text-xs font-medium text-slate-700">Nama Kepala Sekolah</label>
                        <input
                          id="modul-headmaster"
                          type="text"
                          value={namaKepalaSekolah}
                          onChange={(e) => setNamaKepalaSekolah(e.target.value)}
                          className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                        />
                      </div>
                      <div>
                        <label htmlFor="modul-headmaster-nip" className="mb-1 block text-xs font-medium text-slate-700">NIP Kepala Sekolah</label>
                        <input
                          id="modul-headmaster-nip"
                          type="text"
                          value={nipKepalaSekolah}
                          onChange={(e) => setNipKepalaSekolah(e.target.value)}
                          className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                        />
                      </div>
                      <div>
                        <label htmlFor="modul-teacher" className="mb-1 block text-xs font-medium text-slate-700">Nama Guru</label>
                        <input
                          id="modul-teacher"
                          type="text"
                          value={namaGuru}
                          onChange={(e) => setNamaGuru(e.target.value)}
                          className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                        />
                      </div>
                      <div>
                        <label htmlFor="modul-teacher-nip" className="mb-1 block text-xs font-medium text-slate-700">NIP Guru</label>
                        <input
                          id="modul-teacher-nip"
                          type="text"
                          value={nipGuru}
                          onChange={(e) => setNipGuru(e.target.value)}
                          className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                        />
                      </div>
                    </div>
                  </details>
                </div>
              </details>

              <details open className="rounded-lg border border-slate-200">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 text-sm font-semibold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-700">
                  <span>2. Detail & Tujuan Pembelajaran</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
                </summary>
                <div className="space-y-3 border-t border-slate-200 p-3">
                  <div>
                    <label htmlFor="modul-material" className="mb-1 block text-xs font-medium text-slate-700">Materi Pokok</label>
                    <input
                      id="modul-material"
                      type="text"
                      value={materiPokok}
                      onChange={(e) => setMateriPokok(e.target.value)}
                      className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                    />
                  </div>

                  <div>
                    <label htmlFor="modul-model" className="mb-1 block text-xs font-medium text-slate-700">Model Pembelajaran</label>
                    <select
                      id="modul-model"
                      value={modelPembelajaran}
                      onChange={(e) => setModelPembelajaran(e.target.value)}
                      className="h-9 w-full rounded-md border border-slate-300 bg-white px-2.5 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
                    >
                      <option value="Problem Based Learning">Problem Based Learning</option>
                      <option value="Project Based Learning">Project Based Learning</option>
                      <option value="Discovery Learning">Discovery Learning</option>
                    </select>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-slate-800">Tujuan Pembelajaran (TP)</h3>
                      <span className="rounded-full bg-teal-50 px-2 py-0.5 text-xs font-semibold text-teal-900">
                        {selectedTPIds.length} dipilih / {filteredTPs.length}
                      </span>
                    </div>
                    <div className="max-h-44 divide-y divide-slate-200 overflow-y-auto rounded-md border border-slate-200 px-2">
                      {filteredTPs.length === 0 ? (
                        <p className="px-1 py-3 text-xs leading-5 text-slate-600">
                          Belum ada TP tersimpan untuk mata pelajaran {mataPelajaran}.
                        </p>
                      ) : (
                        filteredTPs.map(tp => (
                          <label key={tp.id} className="flex cursor-pointer items-start gap-2.5 py-2.5 text-sm hover:bg-teal-50/60">
                            <input
                              type="checkbox"
                              checked={selectedTPIds.includes(tp.id)}
                              onChange={() => toggleCheckboxTP(tp.id)}
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-teal-700 focus:ring-teal-700"
                            />
                            <span className="min-w-0 leading-5 text-slate-800">
                              <span className="font-semibold">{tp.chapter}: </span>
                              {tp.tp}
                            </span>
                          </label>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </details>

              <details className="rounded-lg border border-slate-200">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-2.5 text-sm font-semibold text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-teal-700">
                  <span>3. Dimensi Profil Lulusan</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
                </summary>
                <div className="grid grid-cols-2 gap-2 border-t border-slate-200 p-3">
                  {dimensionOptions.map(({ key, label }) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={dimensi[key]}
                      onClick={() => toggleDimensi(key)}
                      className={`min-h-9 rounded-md border px-2.5 py-1.5 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 focus-visible:ring-offset-1 ${
                        dimensi[key]
                          ? 'border-teal-700 bg-teal-700 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {dimensi[key] && <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />}
                      {label}
                    </button>
                  ))}
                </div>
              </details>
            </div>
          </section>

          <section className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm xl:col-span-5">
            <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Pratinjau Modul Ajar</h2>
                <p className="mt-0.5 text-xs text-slate-600">
                  {generatedModul ? 'Draf hasil generate' : 'Pratinjau draf berdasarkan konfigurasi'}
                </p>
              </div>
              <FileText className="h-5 w-5 shrink-0 text-teal-800" aria-hidden="true" />
            </header>

            <div className="max-h-[calc(100vh-15rem)] overflow-y-auto bg-slate-100/70 p-3 sm:p-4">
              {loading ? (
                <div className="flex min-h-[32rem] flex-col items-center justify-center rounded-lg border border-slate-200 bg-white px-6 text-center">
                  <Loader2 className="mb-3 h-8 w-8 animate-spin text-teal-700" />
                  <p className="text-sm font-semibold text-slate-900">{loadingMessage}</p>
                  <p className="mt-1 text-xs text-slate-600">Pratinjau akan diperbarui setelah modul selesai dibuat.</p>
                </div>
              ) : (
                <article className="mx-auto min-h-[32rem] max-w-3xl bg-white px-5 py-7 shadow-sm sm:px-8 sm:py-9">
                  <div className="mb-5 border-b border-slate-200 pb-4 text-center">
                    <p className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-teal-50 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-teal-900">
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      {generatedModul ? 'Pratinjau draf modul ajar' : 'Pratinjau draf dari isian'}
                    </p>
                    <h3 className="text-base font-bold leading-6 text-slate-950 sm:text-lg">
                      MODUL AJAR KURIKULUM MERDEKA — {(generatedModul?.subject || mataPelajaran).toUpperCase()}
                    </h3>
                    <p className="mt-2 text-xs leading-5 text-slate-700">
                      {generatedModul?.school || namaSekolah} &middot; Kelas {generatedModul?.grade || kelas} / Fase {generatedModul?.fase || fase}
                      {' '}&middot; Alokasi: {generatedModul?.alokasi || alokasiWaktu}
                    </p>
                  </div>

                  {generatedModul ? (
                    <>
                      <div
                        className="modul-ajar-preview text-sm leading-relaxed text-slate-800"
                        dangerouslySetInnerHTML={{ __html: markdownToHtml(generatedModul.konten_ai) }}
                      />
                      <style jsx>{`
                        .modul-ajar-preview :global(h2) { font-size: 1.05rem; font-weight: 800; margin: 1.5rem 0 .6rem; padding-bottom: .35rem; border-bottom: 1px solid #cbd5e1; color: #0f172a; }
                        .modul-ajar-preview :global(h3) { font-size: .98rem; font-weight: 800; margin: 1.15rem 0 .5rem; color: #134e4a; }
                        .modul-ajar-preview :global(h4), .modul-ajar-preview :global(h5) { font-weight: 700; margin: .9rem 0 .4rem; }
                        .modul-ajar-preview :global(p) { margin: .45rem 0 .8rem; text-align: left; }
                        .modul-ajar-preview :global(ul), .modul-ajar-preview :global(ol) { margin: .4rem 0 .9rem; padding-left: 1.5rem; }
                        .modul-ajar-preview :global(ul) { list-style: disc; }
                        .modul-ajar-preview :global(ol) { list-style: decimal; }
                        .modul-ajar-preview :global(li) { margin: .25rem 0; padding-left: .15rem; }
                        .modul-ajar-preview :global(.md-table) { width: 100%; border-collapse: collapse; margin: .8rem 0 1.2rem; font-family: Arial, sans-serif; font-size: .78rem; }
                        .modul-ajar-preview :global(.md-table th), .modul-ajar-preview :global(.md-table td) { border: 1px solid #cbd5e1; padding: .5rem; vertical-align: top; }
                        .modul-ajar-preview :global(.md-table th) { background: #f0fdfa; color: #134e4a; font-weight: 800; }
                        .modul-ajar-preview :global(blockquote) { border-left: 2px solid #0f766e; padding-left: .8rem; margin: .8rem 0; color: #334155; }
                        .modul-ajar-preview :global(pre) { white-space: pre-wrap; background: #f8fafc; padding: .75rem; border-radius: .5rem; }
                        .modul-ajar-preview :global(hr) { margin: 1rem 0; border-color: #e2e8f0; }
                      `}</style>
                    </>
                  ) : (
                    <div className="space-y-5 text-sm text-slate-800">
                      <section>
                        <h4 className="border-b border-slate-200 pb-1.5 text-sm font-bold text-slate-900">A. INFORMASI UMUM</h4>
                        <dl className="mt-2 grid grid-cols-1 gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
                          <div><dt className="font-semibold text-slate-700">Materi Pokok</dt><dd className="mt-0.5">{materiPokok || 'Belum diisi'}</dd></div>
                          <div><dt className="font-semibold text-slate-700">Model Pembelajaran</dt><dd className="mt-0.5">{modelPembelajaran}</dd></div>
                          <div><dt className="font-semibold text-slate-700">Semester</dt><dd className="mt-0.5">{semester}</dd></div>
                          <div><dt className="font-semibold text-slate-700">Tahun Pelajaran</dt><dd className="mt-0.5">{tahunPelajaran}</dd></div>
                        </dl>
                      </section>
                      <section>
                        <h4 className="border-b border-slate-200 pb-1.5 text-sm font-bold text-slate-900">B. TUJUAN PEMBELAJARAN</h4>
                        {selectedTPIds.length > 0 ? (
                          <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-xs leading-5">
                            {filteredTPs.filter(tp => selectedTPIds.includes(tp.id)).map(tp => (
                              <li key={tp.id}><span className="font-semibold">{tp.chapter}:</span> {tp.tp}</li>
                            ))}
                          </ol>
                        ) : (
                          <p className="mt-2 text-xs leading-5 text-slate-600">
                            Pilih TP dari konfigurasi untuk menampilkannya dalam pratinjau ini.
                          </p>
                        )}
                      </section>
                      <section>
                        <h4 className="border-b border-slate-200 pb-1.5 text-sm font-bold text-slate-900">C. RANCANGAN KEGIATAN</h4>
                        <p className="mt-2 text-xs leading-5 text-slate-600">
                          Rincian kegiatan, asesmen, dan diferensiasi akan disusun AI setelah Anda membuat modul ajar.
                        </p>
                      </section>
                    </div>
                  )}
                </article>
              )}
            </div>
          </section>

          <aside className="min-w-0 space-y-4 xl:col-span-3">
            <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              <header className="border-b border-slate-200 px-4 py-3.5">
                <h2 className="text-sm font-bold text-slate-900">Asisten AI & Eksekusi</h2>
              </header>
              <div className="space-y-4 p-4">
                <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-3">
                  <div>
                    <p className="text-xs font-semibold text-slate-800">Kelengkapan Konfigurasi</p>
                    <p className="mt-1 text-2xl font-bold leading-none text-teal-800">{completenessPercent}%</p>
                  </div>
                  <div
                    role="progressbar"
                    aria-label="Kelengkapan konfigurasi"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={completenessPercent}
                    className="grid h-14 w-14 shrink-0 place-items-center rounded-full"
                    style={{ background: `conic-gradient(#0f766e ${completenessPercent}%, #e2e8f0 0)` }}
                  >
                    <span className="grid h-10 w-10 place-items-center rounded-full bg-white text-[10px] font-semibold text-slate-700">
                      {completenessPercent}%
                    </span>
                  </div>
                </div>

                <Button
                  type="button"
                  onClick={handleGenerate}
                  disabled={loading}
                  className="h-11 w-full rounded-lg bg-teal-700 font-semibold text-white shadow-sm hover:bg-teal-800 focus-visible:ring-teal-700"
                >
                  {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
                  {loading ? 'Menyusun Modul...' : generatedModul ? 'Regenerasi Modul Ajar' : 'Buat Modul Ajar Deep Learning'}
                </Button>
                <p className="text-center text-xs leading-5 text-slate-600">
                  AI menggunakan TP terpilih dan dimensi profil lulusan yang aktif.
                </p>

                <div className="rounded-lg border border-slate-200 p-3">
                  <h3 className="text-xs font-semibold text-slate-900">Parameter AI & Diferensiasi</h3>
                  <dl className="mt-3 space-y-2 text-xs">
                    <div className="flex justify-between gap-3">
                      <dt className="text-slate-600">Model Pembelajaran</dt>
                      <dd className="text-right font-medium text-slate-900">{modelPembelajaran}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-slate-600">TP Terpilih</dt>
                      <dd className="font-medium text-slate-900">{selectedTPIds.length} dari {filteredTPs.length}</dd>
                    </div>
                    <div className="flex justify-between gap-3">
                      <dt className="text-slate-600">Dimensi Aktif</dt>
                      <dd className="font-medium text-slate-900">{selectedDimensions.length} dari {dimensionOptions.length}</dd>
                    </div>
                  </dl>
                  {selectedDimensions.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {selectedDimensions.map(({ key, label }) => (
                        <span key={key} className="rounded-full bg-teal-50 px-2 py-1 text-[10px] font-medium text-teal-900">
                          {label}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <h3 className="mb-2 text-xs font-semibold text-slate-900">Aksi Cepat</h3>
                  {generatedModul ? (
                    <div className="space-y-2">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => handleExportWord(generatedModul)}
                        className="h-10 w-full justify-start rounded-lg border-slate-300 text-teal-900 hover:bg-teal-50 hover:text-teal-950"
                      >
                        <Download className="mr-2 h-4 w-4" />
                        Unduh Modul Word
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handleSaveModule}
                        disabled={loading}
                        className="h-10 w-full justify-start rounded-lg border-slate-300 text-teal-900 hover:bg-teal-50 hover:text-teal-950"
                      >
                        <CheckCircle2 className="mr-2 h-4 w-4" />
                        Simpan ke Modul Tersimpan
                      </Button>
                    </div>
                  ) : (
                    <p className="rounded-lg bg-slate-50 px-3 py-2.5 text-xs leading-5 text-slate-600">
                      Tombol unduh dan simpan tersedia setelah modul berhasil dibuat.
                    </p>
                  )}
                </div>
              </div>
            </section>
          </aside>
        </div>
      )}

      {activeTab === 'tersimpan' && (
        <section
          id="modul-tabpanel-saved"
          role="tabpanel"
          aria-labelledby="modul-tab-saved"
          className="space-y-5"
        >
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm md:flex-row md:items-center md:justify-between">
            <div className="relative w-full md:max-w-sm">
              <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="search"
                aria-label="Cari modul ajar"
                placeholder="Cari judul materi pokok..."
                value={searchKeyword}
                onChange={(e) => setSearchKeyword(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white pl-10 pr-4 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20"
              />
            </div>
          </div>

          {filteredModules.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
              <FileText className="mx-auto mb-3 h-8 w-8 text-slate-500" />
              <h3 className="text-base font-semibold text-slate-900">Tidak ada Modul Ajar tersimpan</h3>
              <p className="mt-1 text-sm text-slate-600">Modul yang disimpan akan muncul di sini.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {filteredModules.map(mod => (
                <article key={mod.id} className="flex min-w-0 flex-col justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <span className="rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-900">
                        {mod.subject}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleExportWord(mod)}
                          className="rounded-md p-2 text-teal-900 transition hover:bg-teal-50 hover:text-teal-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-700"
                          title="Unduh Word"
                          aria-label={`Unduh modul ${mod.materi} sebagai Word`}
                        >
                          <Download className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteModule(mod.id)}
                          className="rounded-md p-2 text-red-800 transition hover:bg-red-50 hover:text-red-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-700"
                          title="Hapus"
                          aria-label={`Hapus modul ${mod.materi}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                    <h3 className="mt-3 break-words text-base font-bold text-slate-950">{mod.materi}</h3>
                    <p className="mt-1 text-sm text-slate-600">Penyusun: {mod.teacher} · Model: {mod.model}</p>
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