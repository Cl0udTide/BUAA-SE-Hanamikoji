const SCORE: i8[] = [2, 2, 2, 3, 3, 4, 5];
const TIER: i8[] = [1, 1, 1, 2, 2, 3, 4];

export function hanamikoji_judge(board: Int8Array, round: i8): i8 {
  if (board.length != 7) {
    throw new Error("Invalid board length: must be exactly 7");
  }
  if (round != 1 && round != 2 && round != 3) {
    throw new Error("Invalid round: must be 1, 2, or 3");
  }

  let myCount: i8 = 0;
  let oppCount: i8 = 0;
  let myScore: i8 = 0;
  let oppScore: i8 = 0;
  let myHighestTier: i8 = 0;
  let oppHighestTier: i8 = 0;

  for (let i = 0; i < 7; i++) {
    const tmp = board[i];
    if (tmp != -1 && tmp != 0 && tmp != 1) {
      throw new Error("Invalid board value: marker must be -1, 0, or 1");
    }

    if (tmp == 1) {
      myCount += 1;
      myScore += SCORE[i];
      if (TIER[i] > myHighestTier) myHighestTier = TIER[i];
    } else if (tmp == -1) {
      oppCount += 1;
      oppScore += SCORE[i];
      if (TIER[i] > oppHighestTier) oppHighestTier = TIER[i];
    }
  }

  if (myScore >= 11) return 1;
  if (oppScore >= 11) return -1;

  if (myCount >= 4) return 1;
  if (oppCount >= 4) return -1;

  if (round != 3) return 0;

  if (myScore > oppScore) return 1;
  if (oppScore > myScore) return -1;

  if (myHighestTier > oppHighestTier) return 1;
  if (oppHighestTier > myHighestTier) return -1;

  return 2;
}
