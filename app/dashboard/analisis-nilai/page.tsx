import { redirect } from 'next/navigation';

export default function AnalisisNilaiRedirect() {
  redirect('/dashboard/analisis-tp?tab=analisis-kelas');
}
