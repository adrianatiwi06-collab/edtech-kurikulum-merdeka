import type { TPAchievementAnalysis } from '@/types';

export type TPInterventionTarget = TPAchievementAnalysis['tp_analysis'][number];

export function getRecommendedTPs(
  tpResults: TPInterventionTarget[],
  needsRemedial: boolean
): TPInterventionTarget[] {
  if (tpResults.length === 0) return [];

  const candidates = tpResults.filter(tp =>
    needsRemedial ? tp.percentage < 70 : tp.percentage >= 85
  );
  if (candidates.length > 0) return candidates;

  const strongestOrWeakest = [...tpResults].sort((a, b) =>
    needsRemedial ? a.percentage - b.percentage : b.percentage - a.percentage
  );
  return [strongestOrWeakest[0]];
}
