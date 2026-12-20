// Available AI Models Configuration
// This file is separate from gemini.ts to avoid importing server-side code in client components

export const AVAILABLE_MODELS = [
  { 
    value: 'gemini-3.8-flash', 
    label: '⚡ Gemini 3.8 Flash (Recommended - Modul Ajar & Soal HOTS)' 
  },
  { 
    value: 'gemini-3.5-flash-lite', 
    label: '🚀 Gemini 3.5 Flash-Lite (Cepat & Hemat Kuota - TP & ATP)' 
  },
  { 
    value: 'gemini-3.6-flash', 
    label: '✨ Gemini 3.6 Flash (Alternatif Seimbang)' 
  },
  { 
    value: 'gemini-3.1-flash-lite', 
    label: '💨 Gemini 3.1 Flash-Lite (Ringan)' 
  },
  { 
    value: 'gemini-2.5-flash-lite', 
    label: '📦 Gemini 2.5 Flash-Lite (Legacy / Khusus Akun Lama)' 
  }
] as const;

export type ModelValue = typeof AVAILABLE_MODELS[number]['value'];