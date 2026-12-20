import { calculateTPRecapPercentage } from '../tp-recap';

describe('calculateTPRecapPercentage', () => {
  it('uses the essay-only score index and configured essay weight', () => {
    const percentage = calculateTPRecapPercentage(
      [
        { number: 6, type: 'Essay' },
        { number: 7, type: 'Essay' }
      ],
      ['A', 'B', 'C', 'D', 'A'],
      [4, 8],
      [],
      {
        multipleChoice: [1, 1, 1, 1, 1],
        essay: [5, 10]
      }
    );

    expect(percentage).toBeCloseTo(80);
  });

  it('includes weighted multiple-choice and essay scores in the TP percentage', () => {
    const percentage = calculateTPRecapPercentage(
      [
        { number: 1, type: 'PG' },
        { number: 6, type: 'Essay' }
      ],
      ['A', 'B', 'C', 'D', 'A'],
      [4],
      ['A', 'B', 'C', 'D', 'A'],
      {
        multipleChoice: [1, 1, 1, 1, 1],
        essay: [5]
      }
    );

    expect(percentage).toBeCloseTo(83.3333, 3);
  });
});
