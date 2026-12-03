import { NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const maxDuration = 60;

const MAX_FILE_SIZE = 4 * 1024 * 1024; // 4MB
const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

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

function selectActiveModel(availableModels: any[]): string {
  const generativeModels = availableModels.filter(
    (m: any) =>
      Array.isArray(m.supportedGenerationMethods) &&
      m.supportedGenerationMethods.includes('generateContent')
  );

  for (const preferred of PREFERRED_MODELS) {
    const match = generativeModels.find((m: any) => m.name === preferred);
    if (match) return match.name;
  }

  const safeTextModel = generativeModels.find((m: any) => {
    const name = String(m.name || '').toLowerCase();
    return (
      !name.includes('tts') &&
      !name.includes('audio') &&
      !name.includes('image') &&
      !name.includes('imagen') &&
      !name.includes('veo') &&
      !name.includes('embedding')
    );
  });

  if (safeTextModel) return safeTextModel.name;

  throw new Error('Tidak ada model Gemini teks/multimodal yang tersedia untuk API Key ini.');
}

async function listModels(apiKey: string): Promise<any[]> {
  // API key dikirim lewat header (bukan query string) agar tidak ikut
  // tercetak di pesan error / log.
  const response = await fetch(`${GEMINI_BASE_URL}/models?pageSize=1000`, {
    method: 'GET',
    headers: { 'x-goog-api-key': apiKey },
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

async function callGemini(apiKey: string, activeModel: string, parts: any[]): Promise<string> {
  const endpoint = `${GEMINI_BASE_URL}/${activeModel}:generateContent`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      contents: [{ parts }],
      generationConfig: {
        responseMimeType: 'application/json',
      },
    }),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data?.error?.message || `HTTP ${response.status} dari Gemini API`);
  }

  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text || typeof text !== 'string') {
    throw new Error('Respons model kosong atau tidak mengandung teks.');
  }

  return text;
}

function cleanAndParseJson(rawText: string) {
  let cleaned = rawText.trim();
  if (cleaned.includes('```')) {
    cleaned = cleaned.replace(/```json/gi, '').replace(/```/g, '').trim();
  }
  return JSON.parse(cleaned);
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

    const availableModels = await listModels(apiKey);
    const activeModel = selectActiveModel(availableModels);

    const prompt = `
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

    let aiResponseText = '';
    let extractionSuccess = false;
    let visualErrorMessage = '';

    try {
      const base64Pdf = buffer.toString('base64');
      aiResponseText = await callGemini(apiKey, activeModel, [
        { text: prompt },
        { inlineData: { mimeType: 'application/pdf', data: base64Pdf } },
      ]);
      extractionSuccess = true;
    } catch (error: any) {
      visualErrorMessage = error?.message || 'Gagal memproses Mode Visual';
      console.warn('Mode Visual gagal:', visualErrorMessage);
    }

    if (!extractionSuccess) {
      try {
        const pdfParseModule = await import('pdf-parse');
        const pdfParse = (pdfParseModule as any).default || pdfParseModule;
        const pdfData = await pdfParse(buffer);
        const extractedText = String(pdfData?.text || '').trim();

        if (!extractedText) {
          throw new Error('Teks tidak dapat diekstrak dari PDF.');
        }

        aiResponseText = await callGemini(apiKey, activeModel, [
          {
            text: `${prompt}\n\n--- BERIKUT ADALAH TEKS DARI PDF SOAL ---\n\n${extractedText}`,
          },
        ]);
        extractionSuccess = true;
      } catch (err: any) {
        const textErrorMessage = err?.message || 'Gagal memproses Mode Teks';
        throw new Error(
          `Kedua mode (Visual & Teks) gagal pada model ${activeModel}. Visual: ${visualErrorMessage} | Teks: ${textErrorMessage}`
        );
      }
    }

    const structuredQuestions = cleanAndParseJson(aiResponseText);
    return NextResponse.json({
      success: true,
      modelUsed: activeModel,
      questions: structuredQuestions,
    });
  } catch (error: any) {
    console.error('Error Fatal Bank Soal Upload:', error?.message || error);
    return NextResponse.json(
      { error: error?.message || 'Terjadi kesalahan saat memproses PDF' },
      { status: 500 }
    );
  }
}
