export interface TPRecapQuestion {
  number: number;
  type: string;
}

export interface TPRecapWeights {
  multipleChoice: number[];
  essay: number[];
}

export function calculateTPRecapPercentage(
  questions: TPRecapQuestion[],
  mcAnswers: string[],
  essayScores: number[],
  answerKeys: string[],
  weights: TPRecapWeights
): number {
  let totalScore = 0;
  let maxScore = 0;

  questions.forEach(question => {
    if (question.type === 'PG') {
      const answerIndex = question.number - 1;
      const weight = weights.multipleChoice[answerIndex] ?? 1;
      const studentAnswer = mcAnswers[answerIndex];
      const correctAnswer = answerKeys[answerIndex];

      if (
        studentAnswer &&
        correctAnswer &&
        String(studentAnswer).toUpperCase() === String(correctAnswer).toUpperCase()
      ) {
        totalScore += weight;
      }
      maxScore += weight;
      return;
    }

    const essayIndex = question.number - weights.multipleChoice.length - 1;
    const weight = weights.essay[essayIndex] ?? 10;

    totalScore += essayScores[essayIndex] ?? 0;
    maxScore += weight;
  });

  return maxScore > 0 ? (totalScore / maxScore) * 100 : 0;
}
