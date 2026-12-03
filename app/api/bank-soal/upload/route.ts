import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_FILE_SIZE = 4 * 1024 * 1024; // 4MB
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

// Batas total waktu pemrosesan (harus < maxDuration).
const TOTAL_BUDGET_MS = 50_000;
const PER_REQUEST_TIMEOUT_MS = 25_000;
const MIN_TIME_PER_ATTEMPT_MS = 5_000;
const RETRIES_PER_MODEL = 2; // total percobaan per model untuk error sementara
const MAX_MODELS_TO_TRY = 4;

const PREFERRED_MODELS = [
  'models/gemini-3.8-flash',
  'models/gemini-3.5-flash-lite',
  'models/gemini-3.1-flash-lite',
  'models/gemini-4-hydrogen',
  'models/gemini-3.6-flash',
  'models/gemini-2.5-flash',
  'models/gemini-2.0-flash',
  'models/gemini-1.5-flash',
];

class GeminiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'GeminiError';
    this.status = status;
  }
}

// Error sementara: model sibuk / kuota sesaat / gangguan server / timeout.
function isRetriable(status: number): boolean {
  return [429, 500, 502, 503, 504].includes(status);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isSafeTextModel(name: string): boolean {
  const n = name.toLowerCase();
  return !['tts', 'audio', 'image', 'imagen', 'veo', 'embedding', 'aqa', 'robotics', 'live', 'computer-use'].some(
    (bad) => n.includes(bad)
  );
}

// Urutan model yang akan dicoba: model favorit yang tersedia dulu,
// lalu model teks lain yang mendukung generateContent.
function getCandidateModels(availableModels: any[]): string[] {
  const generative = availableModels
    .filter(
      (m: any) =>
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('generateContent')
    )
    .map((m: any) => String(m.name));

  const preferredAvailable = PREFERRED_MODELS.filter((p) => generative.includes(p));
  const others = generative.filter(
    (name) => !preferredAvailable.includes(name) && isSafeTextModel(name)
  );

  const candidates = [...preferredAvailable, ...others].slice(0, MAX_MODELS_TO_TRY);

  if (candidates.length === 0) {
    throw new Error('Tidak ada model Gemini teks/multimodal yang tersedia untuk API Key ini.');
  }
  return candidates;
}

async function listModels(apiKey: string): Promise<any[]> {
  // API key dikirim lewat header (bukan query string) agar tidak ikut
  // tercetak di pesan error / log.
  const response = await fetch(`${GEMINI_BASE_URL}/models?pageSize=1000`, {
    method: 'GET',
    headers: { 'x-goog-api-key': apiKey },
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    let detail = '';
    try {
      const errData = await response.json();
      detail = errData?.error?.message || '';
    } catch {
      // abaikan jika body bukan JSON
    }
    throw new Error(
      `Gagal memverifikasi API Key ke server Google (HTTP ${response.status})${
        detail ? `: ${detail}` : ''
      }`
    );
  }

  const data = await response.json();
  return Array.isArray(data.models) ? data.models : [];
}

async function callGemini(
  apiKey: string,
  model: string,
  parts: any[],
  timeoutMs: number
): Promise<string> {
  const endpoint = `${GEMINI_BASE_URL}/${model}:generateContent`;

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ parts }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err: any) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw new GeminiError('Permintaan ke Gemini melewati batas waktu.', 504);
    }
    throw new GeminiError(err?.message || 'Gagal terhubung ke Gemini.', 502);
  }

  let data: any = null;
  try {
    data = await response.json();
  } catch {
    // body bukan JSON
  }

  if (!response.ok) {
    throw new GeminiError(
      data?.error?.message || `HTTP ${response.status} dari Gemini API`,
      response.status
    );
  }

  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text || typeof text !== 'string') {
    throw new GeminiError('Respons model kosong atau tidak mengandung teks.', 502);
  }

  return text;
}

// Panggil Gemini dengan retry untuk error sementara.
async function callGeminiWithRetry(
  apiKey: string,
  model: string,
  parts: any[],
  deadline: number
): Promise<string> {
  let lastError: GeminiError | null = null;

  for (let attempt = 1; attempt <= RETRIES_PER_MODEL; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining < MIN_TIME_PER_ATTEMPT_MS) {
      throw lastError || new GeminiError('Waktu pemrosesan habis.', 504);
    }

    try {
      return await callGemini(apiKey, model, parts, Math.min(PER_REQUEST_TIMEOUT_MS, remaining));
    } catch (err: any) {
      const e =
        err instanceof GeminiError ? err : new GeminiError(err?.message || 'Error tidak diketahui', 500);
      lastError = e;

      if (!isRetriable(e.status) || attempt === RETRIES_PER_MODEL) throw e;
      await sleep(1500 * attempt);
    }
  }

  throw lastError || new GeminiError('Gagal memanggil Gemini.', 500);
}

function cleanAndParseJson(rawText: string) {
  let cleaned = rawText.trim();
  if (cleaned.includes('```')) {
    cleaned = cleaned.replace(/```json/gi, '').replace(/```/g, '').trim();
  }
  return JSON.parse(cleaned);
}

async function extractPdfText(buffer: Buffer): Promise<string> {
  const pdfParseModule = await import('pdf-parse');
  const pdfParse = (pdfParseModule as any).default || pdfParseModule;
  const pdfData = await pdfParse(buffer);
  const text = String(pdfData?.text || '').trim();
  if (!text) throw new Error('Teks tidak dapat diekstrak dari PDF.');
  return text;
}

const PROMPT = `
      INSTRUKSI SANGAT PENTING:
      Tugasmu adalah membedah dokumen ujian ini dan mengekstrak soal-soalnya ke dalam format JSON.

      ATURAN EKSTRAKSI:
      - Untuk Pilihan Ganda (multipleChoice): ekstrak semua pilihan yang ada. Bobot (weight) default = 1.
      - Jika ada GAMBAR di dalam soal dan kamu bisa melihatnya, buatkan deskripsi singkat di dalam kurung siku. Contoh: "Perhatikan gambar [jam dinding pukul 07.00] berikut!"
      - Untuk Esai (essay): bobot (weight) default = 10.
      - "correctAnswer" hanya berisi SATU huruf kapital. Jika tidak ada kunci jawaban, tebak jawaban yang paling rasional.

      PENTING: Output WAJIB berupa teks JSON murni yang valid dengan struktur persis seperti ini:
      {
        "multipleChoice": [
          {
            "questionNumber": 1,
            "question": "Teks pertanyaan?",
            "options": { "A": "Pilihan A", "B": "Pilihan B", "C": "Pilihan C" },
            "correctAnswer": "A",
            "weight": 1,
            "relatedTP": ""
          }
        ],
        "essay": [
          {
            "questionNumber": 1,
            "question": "Teks pertanyaan?",
            "weight": 10,
            "relatedTP": ""
          }
        ]
      }
    `;

// Ekstrak soal dengan satu model: coba Mode Visual dulu.
// Jika modelnya sibuk (error sementara), langsung lempar error agar
// route pindah ke model berikutnya. Mode Teks hanya dicoba kalau
// Mode Visual gagal karena alasan lain (mis. PDF tidak bisa dibaca model).
async function extractWithModel(
  apiKey: string,
  model: string,
  buffer: Buffer,
  deadline: number
): Promise<any> {
  const base64Pdf = buffer.toString('base64');

  try {
    const text = await callGeminiWithRetry(
      apiKey,
      model,
      [{ text: PROMPT }, { inlineData: { mimeType: 'application/pdf', data: base64Pdf } }],
      deadline
    );
    return cleanAndParseJson(text);
  } catch (visualErr: any) {
    const status = visualErr instanceof GeminiError ? visualErr.status : 0;
    if (isRetriable(status)) throw visualErr;

    console.warn(`Mode Visual gagal (${model}):`, visualErr?.message);

    try {
      const extractedText = await extractPdfText(buffer);
      const text = await callGeminiWithRetry(
        apiKey,
        model,
        [{ text: `${PROMPT}\n\n--- BERIKUT ADALAH TEKS DARI PDF SOAL ---\n\n${extractedText}` }],
        deadline
      );
      return cleanAndParseJson(text);
    } catch (textErr: any) {
      const e =
        textErr instanceof GeminiError
          ? textErr
          : new GeminiError(textErr?.message || 'Gagal memproses Mode Teks', 500);
      e.message = `Visual: ${visualErr?.message} | Teks: ${e.message}`;
      throw e;
    }
  }
}

export async function POST(req: Request) {
  try {
    const formData = await req.formData();
    const file = formData.get('file') as File | Blob | null;

    if (!file) {
      return NextResponse.json({ error: 'File tidak ditemukan' }, { status: 400 });
    }

    const fileType = (file as File).type || '';
    const fileName = ((file as File).name || '').toLowerCase();
    if (fileType !== 'application/pdf' && !fileName.endsWith('.pdf')) {
      return NextResponse.json(
        { error: 'Format file tidak didukung. Harap gunakan format PDF.' },
        { status: 400 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    if (buffer.length === 0) {
      return NextResponse.json({ error: 'File PDF kosong.' }, { status: 400 });
    }

    if (buffer.length > MAX_FILE_SIZE) {
      return NextResponse.json(
        { error: 'Ukuran PDF terlalu besar (Maksimal 4MB). Silakan kompres PDF Anda.' },
        { status: 400 }
      );
    }

    const rawApiKey =
      process.env.GEMINI_API_KEY ||
      process.env.NEXT_PUBLIC_GEMINI_API_KEY ||
      '';
    const apiKey = rawApiKey.trim();

    if (!apiKey) {
      return NextResponse.json(
        { error: 'API Key Gemini belum dikonfigurasi di environment variables.' },
        { status: 500 }
      );
    }

    const deadline = Date.now() + TOTAL_BUDGET_MS;

    const availableModels = await listModels(apiKey);
    const candidates = getCandidateModels(availableModels);

    const failures: { model: string; message: string; status: number }[] = [];

    for (const model of candidates) {
      if (deadline - Date.now() < MIN_TIME_PER_ATTEMPT_MS) break;

      try {
        const structuredQuestions = await extractWithModel(apiKey, model, buffer, deadline);
        return NextResponse.json({
          success: true,
          modelUsed: model,
          questions: structuredQuestions,
        });
      } catch (err: any) {
        const status = err instanceof GeminiError ? err.status : 500;
        const message = err?.message || 'Error tidak diketahui';
        console.warn(`Model ${model} gagal (${status}): ${message}`);
        failures.push({ model, message, status });
      }
    }

    // Semua model gagal.
    const allTemporary =
      failures.length > 0 && failures.every((f) => isRetriable(f.status));

    if (allTemporary) {
      return NextResponse.json(
        {
          error:
            'Server AI Google sedang sibuk. Semua model yang dicoba sedang kelebihan beban. Silakan coba lagi dalam beberapa menit.',
          details: failures.map((f) => `${f.model}: ${f.message}`),
        },
        { status: 503 }
      );
    }

    const summary = failures.map((f) => `${f.model} → ${f.message}`).join(' || ');
    return NextResponse.json(
      {
        error: `Gagal mengekstrak soal dari PDF. ${summary || 'Waktu pemrosesan habis.'}`,
      },
      { status: 500 }
    );
  } catch (error: any) {
    console.error('Error Fatal Bank Soal Upload:', error?.message || error);
    return NextResponse.json(
      { error: error?.message || 'Terjadi kesalahan saat memproses PDF' },
      { status: 500 }
    );
  }
}
