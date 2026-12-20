import { getRecommendedTPs } from '../tp-interventions';
import type { TPAchievementAnalysis } from '@/types';

const tpResults: TPAchievementAnalysis['tp_analysis'] = [
  {
    tp_id: 'tp-low',
    tp_text: 'TP rendah',
    chapter: 'Bab 1',
    questions: [],
    total_score: 4,
    max_possible_score: 10,
    percentage: 40,
    achievement_level: 'Belum Berkembang'
  },
  {
    tp_id: 'tp-mid',
    tp_text: 'TP sedang',
    chapter: 'Bab 1',
    questions: [],
    total_score: 7,
    max_possible_score: 10,
    percentage: 70,
    achievement_level: 'Berkembang Sesuai Harapan'
  },
  {
    tp_id: 'tp-high',
    tp_text: 'TP tinggi',
    chapter: 'Bab 1',
    questions: [],
    total_score: 9,
    max_possible_score: 10,
    percentage: 90,
    achievement_level: 'Sangat Berkembang'
  }
];

describe('getRecommendedTPs', () => {
  it('selects TP below 70% for remedial', () => {
    expect(getRecommendedTPs(tpResults, true).map(tp => tp.tp_id)).toEqual(['tp-low']);
  });

  it('selects TP at or above 85% for enrichment', () => {
    expect(getRecommendedTPs(tpResults, false).map(tp => tp.tp_id)).toEqual(['tp-high']);
  });

  it('falls back to the weakest or strongest TP when none crosses its threshold', () => {
    const scoresBetweenThresholds = tpResults.map(tp => ({
      ...tp,
      percentage: tp.percentage === 40 ? 70 : tp.percentage === 90 ? 84 : 75
    }));

    expect(getRecommendedTPs(scoresBetweenThresholds, true).map(tp => tp.tp_id)).toEqual(['tp-low']);
    expect(getRecommendedTPs(scoresBetweenThresholds, false).map(tp => tp.tp_id)).toEqual(['tp-high']);
  });
});
