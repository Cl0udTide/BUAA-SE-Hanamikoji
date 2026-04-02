import test from "node:test";
import assert from "node:assert/strict";
import { hanamikoji_judge } from "../build/release.js";

function judge(board, round) {
  return Number(hanamikoji_judge(Int8Array.from(board), round));
}

test("分值达到 11 分立即获胜（我方）", () => {
  // A+B+G = 2+2+5 = 9, 再加 D(3) 达到 12
  const board = [1, 1, 0, 1, 0, 0, 1];
  assert.equal(judge(board, 1), 1);
});

test("分值达到 11 分立即获胜（对手）", () => {
  // 对手 D+F+G = 3+4+5 = 12
  const board = [0, 0, 0, -1, 0, -1, -1];
  assert.equal(judge(board, 2), -1);
});

test("倾心标记达到 4 枚获胜（我方）", () => {
  // A+B+C+D 共 4 枚，且分数 9(<11)
  const board = [1, 1, 1, 1, 0, 0, 0];
  assert.equal(judge(board, 2), 1);
});

test("倾心标记达到 4 枚获胜（对手）", () => {
  // 对手 A+B+C+E 共 4 枚，分数 9(<11)
  const board = [-1, -1, -1, 0, -1, 0, 0];
  assert.equal(judge(board, 1), -1);
});

test("前两小轮未达成胜利条件返回 0（round=1）", () => {
  const board = [1, -1, 0, 0, 0, 0, 0];
  assert.equal(judge(board, 1), 0);
});

test("前两小轮未达成胜利条件返回 0（round=2）", () => {
  const board = [1, -1, 0, 1, 0, -1, 0];
  assert.equal(judge(board, 2), 0);
});

test("第三轮总分不同时，总分高者获胜（我方）", () => {
  // 我方 A+G=7, 对手 D+E=6
  const board = [1, 0, 0, -1, -1, 0, 1];
  assert.equal(judge(board, 3), 1);
});

test("第三轮总分不同时，总分高者获胜（对手）", () => {
  // 我方 A+B=4, 对手 F=4 再加 D=3，总分 7
  const board = [1, 1, 0, -1, 0, -1, 0];
  assert.equal(judge(board, 3), -1);
});

test("第三轮总分相同按最高档位比较（我方有 G）", () => {
  // 同分 5: 我方 G(5)，对手 D+A(3+2)
  const board = [0, -1, 0, -1, 0, 0, 1];
  assert.equal(judge(board, 3), 1);
});

test("第三轮总分相同按最高档位比较（对手有 F）", () => {
  // 同分 6：我方 D+E(6)，对手 F+B(6)，对手最高档位更高
  const board = [0, -1, 0, 1, 1, -1, 0];
  assert.equal(judge(board, 3), -1);
});

test("第三轮平局返回 2", () => {
  // 双方分数都为 6，且最高档位都为 D/E 档
  // 我方 D+E，对手 D+E
  const board = [1, -1, 0, 1, -1, 0, 0];
  assert.equal(judge(board, 3), 2);
});

test("规则顺序：总分 >=11 优先于标记数 >=4", () => {
  // 我方 A+B+C+E 共 4 枚但仅 9 分；对手 D+F+G 共 12 分
  const board = [1, 1, 1, -1, 1, -1, -1];
  assert.equal(judge(board, 2), -1);
});

test("补充：board 全中立时，round=3 判平局", () => {
  const board = [0, 0, 0, 0, 0, 0, 0];
  assert.equal(judge(board, 3), 2);
});

test("异常处理：非法输入应该抛出异常", () => {
  // 长度不对
  assert.throws(() => judge([1, 0, -1], 1), /Invalid board length/);
  
  // 倾心标记取值不对
  assert.throws(() => judge([1, 0, 2, -1, 0, 0, 0], 1), /Invalid board value/);
  
  // round不合法
  assert.throws(() => judge([1, 0, -1, 0, 0, 0, 0], 4), /Invalid round/);
});
