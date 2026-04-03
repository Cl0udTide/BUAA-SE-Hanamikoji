/**
 * Hanamikoji T3 - 规则严格对齐版（只模拟当前小轮到结束）
 *
 * 设计目标（优先级从高到低）：
 * 1) 输出动作必合法（严格遵守：每回合摸牌/行动/赠予/竞争的时序与数量、usedAction 限制、pending 决策格式）。
 * 2) MCTS 仅模拟“当前这一小轮剩余部分”，在小轮结束后按 board 更新并 judge。
 * 3) ISMCTS 思路：每次迭代对未知部分（对手手牌 + deck + 对手若干 X）做 determinization，再 rollout。
 * 4) 时间守卫：1850ms 截止（预留 150ms 输出/胶水开销）。
 *
 * 说明：
 * - 解析 history/cards_str 与字符串格式化发生在入口；MCTS 热循环不创建 new 对象。
 * - 由于 T3 接口未提供“当前是第几小轮(1/2/3)”，这里用启发式 infer_round（只影响强弱，不影响动作合法性）。
 */

import { Date } from "date";

// 7 种牌 A..G；每 4 bits 存一个牌的数量（0..15）
const FULL_PACK: u32 = 0x22233345; // A2 B2 C2 D3 E3 F4 G5

@inline function getc(p: u32, i: i32): i32 {
  return i32((p >> (i << 2)) & 15);
}

@inline function setc(p: u32, i: i32, v: i32): u32 {
  const shift = i << 2;
  return (p & ~(15 << shift)) | (u32(v & 15) << shift);
}

@inline function addc(p: u32, i: i32, d: i32): u32 {
  return setc(p, i, getc(p, i) + d);
}

function total_cards(p: u32): i32 {
  let s = 0;
  for (let i = 0; i < 7; i++) s += getc(p, i);
  return s;
}

function pack2(a: i32, b: i32): u32 {
  let p: u32 = 0;
  p = addc(p, a, 1);
  p = addc(p, b, 1);
  return p;
}

function pack3(a: i32, b: i32, c: i32): u32 {
  let p: u32 = 0;
  p = addc(p, a, 1);
  p = addc(p, b, 1);
  p = addc(p, c, 1);
  return p;
}

function subtract_pack(dst: u32, src: u32): u32 {
  let p = dst;
  for (let i = 0; i < 7; i++) {
    const d = getc(src, i);
    if (d != 0) p = addc(p, i, -d);
  }
  return p;
}

function draw_nth_letter(p: u32, idx: i32): i32 {
  // 从 pack p 中按“展开序列下标 idx”选出对应牌的索引 i
  let cur = 0;
  for (let i = 0; i < 7; i++) {
    const c = getc(p, i);
    if (idx < cur + c) return i;
    cur += c;
  }
  return 0;
}

// XorShift32 RNG
let rng_state: u32 = 2463534242;
@inline function xorshift32(): u32 {
  let x = rng_state;
  x ^= x << 13;
  x ^= x >> 17;
  x ^= x << 5;
  rng_state = x;
  return x;
}
@inline function rand_below(n: i32): i32 {
  if (n <= 0) return 0;
  return i32(xorshift32() % u32(n));
}

// --------- judge（board 视角：1=我方、-1=对方）-----------------------------
const SCORE: i8[] = [2, 2, 2, 3, 3, 4, 5];
const TIER_ORDER: i8[] = [6, 5, 3, 3, 4, 4, 0, 1, 2]; // placeholder, 不直接用该数组
// 用 tier 逻辑：G(5) > F(4) > D/E(3) > C(2) > B(2) > A(2)；注意 D/E 同档、A/B/C 同档

function tier_score(i: i32): i32 {
  // 归一成比较用档位序：G:3, F:2, D/E:1, A/B/C:0
  if (i == 6) return 3;
  if (i == 5) return 2;
  if (i == 3 || i == 4) return 1;
  return 0;
}

function judge_by_board_myPerspective(boardMy: Int8Array, round: i32): i32 {
  let myScore: i32 = 0;
  let oppScore: i32 = 0;
  let myCount: i32 = 0;
  let oppCount: i32 = 0;

  let myHiTier: i32 = -1;
  let oppHiTier: i32 = -1;

  for (let i = 0; i < 7; i++) {
    const v = boardMy[i];
    if (v == 1) {
      myScore += SCORE[i];
      myCount++;
      const t = tier_score(i);
      if (t > myHiTier) myHiTier = t;
    } else if (v == -1) {
      oppScore += SCORE[i];
      oppCount++;
      const t = tier_score(i);
      if (t > oppHiTier) oppHiTier = t;
    }
  }

  if (myScore >= 11) return 1;
  if (oppScore >= 11) return -1;

  if (myCount >= 4 && oppScore < 11) return 1;
  if (oppCount >= 4 && myScore < 11) return -1;

  if (round < 3) return 0;

  if (myScore != oppScore) return myScore > oppScore ? 1 : -1;

  if (myHiTier != oppHiTier) return myHiTier > oppHiTier ? 1 : -1;

  return 2; // draw
}

function infer_round(boardMy: Int8Array): i32 {
  // boardMy 是“我方视角”的倾心标记（1/-1/0）。严格推断第几轮不可能（有对局歧义），
  // 这里使用启发式：如果双方已有较多非中立标记，则更可能进入第 3 轮。
  let nz = 0;
  for (let i = 0; i < 7; i++) if (boardMy[i] != 0) nz++;
  if (nz == 0) return 1;
  if (nz <= 3) return 2;
  return 3;
}

// --------- 动作编码（仅内部用）------------------------------------------
// kind:
// 1: action type1 (1x) with idx in bits 8.. ; code = 1 | (idx<<8)
// 2: action type2 (2ab) with a in bits 8.. b in bits 12.. ; code = 2 | (a<<8)|(b<<12)
// 3: action type3 (3abc) with a,b,c in bits 8/12/16 ; code=3 | ...
// 4: action type4 (4abcd) with n0..n3 in bits 8/12/16/20 ; code=4 | ...
// 5: gift response "-X" with idx in bits 8.. ; code=5 | (idx<<8)
// 6: compete response "-pair" with side (0=left,1=right) bits 8.. ; code=6 | (side<<8)
@inline function act_kind(a: i32): i32 {
  return a & 255;
}
@inline function pack_play1(c: i32): i32 {
  return 1 | (c << 8);
}
@inline function pack_play2(a: i32, b: i32): i32 {
  return 2 | (a << 8) | (b << 12);
}
@inline function pack_play3(a: i32, b: i32, c: i32): i32 {
  return 3 | (a << 8) | (b << 12) | (c << 16);
}
@inline function pack_play4(n0: i32, n1: i32, n2: i32, n3: i32): i32 {
  return 4 | (n0 << 8) | (n1 << 12) | (n2 << 16) | (n3 << 20);
}
@inline function pack_resp_gift(letter: i32): i32 {
  return 5 | (letter << 8);
}
@inline function pack_resp_compete(side: i32): i32 {
  return 6 | (side << 8);
}

// --------- 根动作统计（root-only MCTS）-------------------------------------
const MAX_ROOT_ACTIONS: i32 = 192;
const MAX_LEGAL_SIM: i32 = 256; // rollout 内枚举/候选上限

const root_actions = new StaticArray<i32>(MAX_ROOT_ACTIONS);
const root_visits = new StaticArray<i32>(MAX_ROOT_ACTIONS);
const root_wins = new StaticArray<f32>(MAX_ROOT_ACTIONS);

const cand_buf = new StaticArray<i32>(MAX_LEGAL_SIM);

// --------- 解析得到的“当前轮根状态”常量（每次调用入口重建）--------------
let g_baseBoard: Int8Array = new Int8Array(7);
let g_myHandPack: u32 = 0;
let g_myHandCount: i32 = 0;
let g_myUsedInit: i32 = 0;
let g_oppUsedInit: i32 = 0;
let g_myRegionKnown: u32 = 0;
let g_oppRegionKnown: u32 = 0;
let g_myDiscardKnown: u32 = 0;
let g_K_oppType1Unknown: i32 = 0; // 对手 past type1 的 X 数（即会进入对手区域的未知牌数量）
let g_D_oppType2DiscardUnknown: i32 = 0; // 对手 past type2 的 X 数（即已弃掉的未知牌数量）

let g_pendingKind: i32 = 0; // 0 none, 3 gift pending, 4 compete pending
let g_pendingProvPid: i32 = 1; // pending provider pid: 0(me) or 1(opp)
let g_pendingGiftPack: u32 = 0; // when kind=3
let g_pendingLeftPack: u32 = 0; // when kind=4
let g_pendingRightPack: u32 = 0; // when kind=4
let g_pendingLeft0: i32 = 0;
let g_pendingLeft1: i32 = 0;
let g_pendingRight0: i32 = 0;
let g_pendingRight1: i32 = 0;

let g_oppHandSize: i32 = 0;
let g_deckLeftSize: i32 = 0;
let g_roundForJudge: i32 = 1;

let g_myPid: i32 = 0; // 当前求解器视角 pid=0 恒定（我方）
let g_pendingChooserIsMe: bool = false;

// --------- pack/idx 编码：A..G -> 0..6 --------------------------------------
@inline function char_idx(ch: i32): i32 {
  // 'A'(65) -> 0, ..., 'G'(71)->6
  if (ch >= 65 && ch <= 71) return ch - 65;
  return -1;
}

function parse_cards_to_pack(cards_str: string): u32 {
  let p: u32 = 0;
  for (let i = 0; i < cards_str.length; i++) {
    const c = char_idx(cards_str.charCodeAt(i));
    if (c >= 0) p = addc(p, c, 1);
  }
  return p;
}

function parse_letter(token: string, pos: i32): i32 {
  return char_idx(token.charCodeAt(pos));
}

function pack_from_letters(token: string, start: i32, len: i32): u32 {
  let p: u32 = 0;
  for (let i = 0; i < len; i++) {
    const idx = char_idx(token.charCodeAt(start + i));
    if (idx >= 0) p = addc(p, idx, 1);
  }
  return p;
}

function make_used_bit(typ: i32): i32 {
  return 1 << (typ - 1);
}

function enough3(hand: u32, a: i32, b: i32, c: i32): bool {
  if (a == b && b == c) return getc(hand, a) >= 3;
  if (a == b) return getc(hand, a) >= 2 && getc(hand, c) >= 1;
  if (b == c) return getc(hand, b) >= 2 && getc(hand, a) >= 1;
  return getc(hand, a) >= 1 && getc(hand, b) >= 1 && getc(hand, c) >= 1;
}

function enough4(hand: u32, a: i32, b: i32, c: i32, d: i32): bool {
  // 通用但稳定：按 idx 统计需求次数
  for (let i = 0; i < 7; i++) {
    let need = 0;
    if (i == a) need++;
    if (i == b) need++;
    if (i == c) need++;
    if (i == d) need++;
    if (need > getc(hand, i)) return false;
  }
  return true;
}

function same_pack2(a: u32, b: u32): bool {
  return a == b;
}

// --------- 从 history 重建根状态常量（用于 determinization + rollout）----
function parse_root_state(history_str: string, cards_str: string, boardMy: Int8Array): bool {
  // reset
  g_myHandPack = parse_cards_to_pack(cards_str);
  g_myHandCount = total_cards(g_myHandPack);
  for (let i = 0; i < 7; i++) g_baseBoard[i] = boardMy[i];
  g_roundForJudge = infer_round(boardMy);

  g_myUsedInit = 0;
  g_oppUsedInit = 0;
  g_myRegionKnown = 0;
  g_oppRegionKnown = 0;
  g_myDiscardKnown = 0;
  g_K_oppType1Unknown = 0;
  g_D_oppType2DiscardUnknown = 0;

  g_pendingKind = 0;
  g_pendingGiftPack = 0;
  g_pendingLeftPack = 0;
  g_pendingRightPack = 0;
  g_pendingLeft0 = 0;
  g_pendingLeft1 = 0;
  g_pendingRight0 = 0;
  g_pendingRight1 = 0;
  g_pendingProvPid = 1;
  g_pendingChooserIsMe = false;

  // history tokens（每段都是一次“正常行动”记录，响应是加在同一段后面的 -choice）
  const segs = history_str.split(" ");
  let m = 0;
  for (let i = 0; i < segs.length; i++) if (segs[i].length > 0) m++;
  if (m == 0) {
    // 初始：没有已执行的正常行动；现在一定是我方先手的正常行动选择
    g_pendingKind = 0;
    g_pendingChooserIsMe = true;
    g_myUsedInit = 0;
    g_oppUsedInit = 0;
    g_myRegionKnown = 0;
    g_oppRegionKnown = 0;
    g_myDiscardKnown = 0;
    g_K_oppType1Unknown = 0;
    g_D_oppType2DiscardUnknown = 0;
    // 此时对手手牌/牌库大小：
    // deck: 初始弃 1 后剩 8；还没进行任何正常行动（m=0），但现在我方已摸到“第一个行动”的那张牌
    // 所以 deckLeft = 8 - m - 1 = 7
    g_oppHandSize = 6; // 对手还没行动，手牌仍是 6
    g_deckLeftSize = 7;
    return true;
  }

  // 计算 token 序号映射（忽略空段）
  let last = "";
  let idx_map = new StaticArray<i32>(m); // 记录原 segs 索引（new 但只在入口一次，不在热循环）
  let ptr = 0;
  for (let i = 0; i < segs.length; i++) {
    const t = segs[i].trim();
    if (t.length == 0) continue;
    idx_map[ptr++] = i;
    last = t;
  }

  // pending 检测：最后一段是 3/4 且没有 '-'
  let typLast: i32 = last.length > 0 ? last.charCodeAt(0) - 48 : 0;
  const dashPos = last.indexOf("-");
  if ((typLast == 3 || typLast == 4) && dashPos < 0) {
    g_pendingKind = typLast;
    g_pendingChooserIsMe = true;
    // provider 是最后一个 normal action 的执行者；因为 chooser=当前决策方(me)，因此 provider 必是对手
    g_pendingProvPid = 1;
    if (g_pendingKind == 3) {
      // last = "3ABC"
      g_pendingGiftPack = pack_from_letters(last, 1, 3);
    } else {
      // last = "4ABCD" -> left pair=AB, right pair=CD
      g_pendingLeft0 = parse_letter(last, 1);
      g_pendingLeft1 = parse_letter(last, 2);
      g_pendingRight0 = parse_letter(last, 3);
      g_pendingRight1 = parse_letter(last, 4);
      g_pendingLeftPack = pack2(g_pendingLeft0, g_pendingLeft1);
      g_pendingRightPack = pack2(g_pendingRight0, g_pendingRight1);
    }
  } else {
    g_pendingKind = 0;
    g_pendingChooserIsMe = true; // 现在决策方是 active(player)（正常行动选择），也可视为“chooser”
  }

  // startPlayer：因为当前决策方为“下一次出牌/响应”的决策者
  // 并且 normal action 交替发生，所以 startPlayerIsMe = (m % 2 == 0)。
  const startPlayerIsMe: bool = (m % 2 == 0);

  // 统计 my/opp 已使用 action 类型、已确定区域计数（已完成动作），并计算 X 数
  let actionsTakenMe = 0;
  let actionsTakenOpp = 0;
  let consumedMe = 0;
  let consumedOpp = 0;

  // 预解析：如果 pending 存在，最后一段跳过区域结算（还没分配到区域）
  let pendingIndex = -1;
  if (g_pendingKind != 0) pendingIndex = m - 1;

  for (let i = 0; i < m; i++) {
    const seg = segs[idx_map[i]].trim();
    if (seg.length == 0) continue;
    const typ = seg.charCodeAt(0) - 48;
    const actorIsMe = ((i % 2) == 0) == startPlayerIsMe;

    if (actorIsMe) {
      actionsTakenMe++;
      consumedMe += typ;
      g_myUsedInit |= make_used_bit(typ);
    } else {
      actionsTakenOpp++;
      consumedOpp += typ;
      g_oppUsedInit |= make_used_bit(typ);
    }

    // pending 的最后一段：不做区域更新
    if (i == pendingIndex) continue;

    if (typ == 1) {
      // "1X" or "1A"
      const ch = seg.charCodeAt(1);
      const c = char_idx(ch);
      if (actorIsMe) {
        if (c >= 0) g_myRegionKnown = addc(g_myRegionKnown, c, 1);
      } else {
        // 对手在我方视角永远是 X
        g_K_oppType1Unknown += 1;
      }
    } else if (typ == 2) {
      // "2XX" or "2BC"
      if (actorIsMe) {
        const c0 = char_idx(seg.charCodeAt(1));
        const c1 = char_idx(seg.charCodeAt(2));
        g_myDiscardKnown = addc(g_myDiscardKnown, c0, 1);
        g_myDiscardKnown = addc(g_myDiscardKnown, c1, 1);
      } else {
        // 对手视角是 "XX"
        g_D_oppType2DiscardUnknown += 2;
      }
    } else if (typ == 3) {
      // "3ABC-D"（resolved）
      const dash = seg.indexOf("-");
      if (dash < 0) return false;
      const choiceCh = char_idx(seg.charCodeAt(dash + 1));
      // offer cards
      const oa = char_idx(seg.charCodeAt(1));
      const ob = char_idx(seg.charCodeAt(2));
      const oc = char_idx(seg.charCodeAt(3));
      let offered = pack3(oa, ob, oc);
      let remaining = offered;
      remaining = addc(remaining, choiceCh, -1);
      const chooserIsMe = !actorIsMe;
      if (chooserIsMe) {
        g_myRegionKnown = addc(g_myRegionKnown, choiceCh, 1);
        g_oppRegionKnown = add_multiset_inc(g_oppRegionKnown, remaining);
      } else {
        g_oppRegionKnown = addc(g_oppRegionKnown, choiceCh, 1);
        g_myRegionKnown = add_multiset_inc(g_myRegionKnown, remaining);
      }
    } else if (typ == 4) {
      // "4ABCD-XY"（resolved）
      const dash = seg.indexOf("-");
      if (dash < 0) return false;
      const xa = char_idx(seg.charCodeAt(dash + 1));
      const xb = char_idx(seg.charCodeAt(dash + 2));
      const la = char_idx(seg.charCodeAt(1));
      const lb = char_idx(seg.charCodeAt(2));
      const ra = char_idx(seg.charCodeAt(3));
      const rb = char_idx(seg.charCodeAt(4));
      const leftPack = pack2(la, lb);
      const rightPack = pack2(ra, rb);
      const choicePack = pack2(xa, xb);
      const chosenIsLeft = same_pack2(choicePack, leftPack);
      const chooserIsMe = !actorIsMe;
      if (chooserIsMe) {
        if (chosenIsLeft) {
          g_myRegionKnown = add_multiset_inc(g_myRegionKnown, leftPack);
          g_oppRegionKnown = add_multiset_inc(g_oppRegionKnown, rightPack);
        } else {
          g_myRegionKnown = add_multiset_inc(g_myRegionKnown, rightPack);
          g_oppRegionKnown = add_multiset_inc(g_oppRegionKnown, leftPack);
        }
      } else {
        // chooser is opp: swap
        if (chosenIsLeft) {
          g_oppRegionKnown = add_multiset_inc(g_oppRegionKnown, leftPack);
          g_myRegionKnown = add_multiset_inc(g_myRegionKnown, rightPack);
        } else {
          g_oppRegionKnown = add_multiset_inc(g_oppRegionKnown, rightPack);
          g_myRegionKnown = add_multiset_inc(g_myRegionKnown, leftPack);
        }
      }
    } else {
      return false;
    }
  }

  // 计算当前 decision 时的对手手牌大小、deck 剩余大小
  // m = normal actions executed count
  // pendingKind=0 时：我方是 active，且已摸到“当前行动那张牌”（因此 deckLeft 要再 -1）
  if (g_pendingKind == 0) {
    // me active already drawn
    const myNeed = 6 + actionsTakenMe - consumedMe + 1;
    if (myNeed != g_myHandCount) {
      // 用于合法性推断；不强行失败（可能因 infer_round/解析等差异），但若差异巨大则直接失败
      if (myNeed - g_myHandCount > 2 || g_myHandCount - myNeed > 2) return false;
    }
    g_oppHandSize = 6 + actionsTakenOpp - consumedOpp;
    g_deckLeftSize = 8 - m - 1;
  } else {
    // pending response: no draw
    const myNeed2 = 6 + actionsTakenMe - consumedMe;
    if (myNeed2 != g_myHandCount) {
      if (myNeed2 - g_myHandCount > 2 || g_myHandCount - myNeed2 > 2) return false;
    }
    g_oppHandSize = 6 + actionsTakenOpp - consumedOpp;
    g_deckLeftSize = 8 - m;
  }

  if (g_oppHandSize < 0 || g_deckLeftSize < 0) return false;
  return true;
}

// 为避免在历史解析里写重复循环：把 multiset src 加到 dst 中
function add_multiset_inc(dst: u32, src: u32): u32 {
  let p = dst;
  for (let i = 0; i < 7; i++) {
    const v = getc(src, i);
    if (v != 0) p = addc(p, i, v);
  }
  return p;
}

// --------- root legal actions 构造 ------------------------------------------
function build_root_actions(): i32 {
  let cnt = 0;

  if (g_pendingKind == 3) {
    // pending gift: chooser outputs "-X" (single letter)
    for (let i = 0; i < 7; i++) {
      if (getc(g_pendingGiftPack, i) > 0) {
        if (cnt >= MAX_ROOT_ACTIONS) break;
        root_actions[cnt++] = pack_resp_gift(i);
      }
    }
    if (cnt == 0) root_actions[cnt++] = pack_resp_gift(0);
    return cnt;
  }

  if (g_pendingKind == 4) {
    // pending compete: chooser outputs "-AB" (choose left or right group)
    root_actions[cnt++] = pack_resp_compete(0);
    root_actions[cnt++] = pack_resp_compete(1);
    return cnt;
  }

  // normal action: enumerate from myHandPack and unused types
  const hand = g_myHandPack;
  // type1
  if ((g_myUsedInit & 1) == 0) {
    for (let i = 0; i < 7; i++) {
      if (getc(hand, i) > 0) {
        if (cnt < MAX_ROOT_ACTIONS) root_actions[cnt++] = pack_play1(i);
      }
    }
  }
  // type2
  if (cnt < MAX_ROOT_ACTIONS && (g_myUsedInit & 2) == 0) {
    for (let a = 0; a < 7; a++) {
      for (let b = a; b < 7; b++) {
        if (a == b) {
          if (getc(hand, a) >= 2) {
            root_actions[cnt++] = pack_play2(a, b);
            if (cnt >= MAX_ROOT_ACTIONS) break;
          }
        } else {
          if (getc(hand, a) >= 1 && getc(hand, b) >= 1) {
            root_actions[cnt++] = pack_play2(a, b);
            if (cnt >= MAX_ROOT_ACTIONS) break;
          }
        }
      }
      if (cnt >= MAX_ROOT_ACTIONS) break;
    }
  }

  // type3
  if (cnt < MAX_ROOT_ACTIONS && (g_myUsedInit & 4) == 0) {
    for (let a = 0; a < 7; a++) {
      for (let b = a; b < 7; b++) {
        for (let c = b; c < 7; c++) {
          if (!enough3(hand, a, b, c)) continue;
          root_actions[cnt++] = pack_play3(a, b, c);
          if (cnt >= MAX_ROOT_ACTIONS) break;
        }
        if (cnt >= MAX_ROOT_ACTIONS) break;
      }
      if (cnt >= MAX_ROOT_ACTIONS) break;
    }
  }

  // type4（pair1: (a,b) pair2: (c,d)，都满足各自 a<=b, c<=d；整体仅限 enough4）
  if (cnt < MAX_ROOT_ACTIONS && (g_myUsedInit & 8) == 0) {
    for (let a = 0; a < 7; a++) {
      for (let b = a; b < 7; b++) {
        for (let c = 0; c < 7; c++) {
          for (let d = c; d < 7; d++) {
            if (!enough4(hand, a, b, c, d)) continue;
            root_actions[cnt++] = pack_play4(a, b, c, d);
            if (cnt >= MAX_ROOT_ACTIONS) break;
          }
          if (cnt >= MAX_ROOT_ACTIONS) break;
        }
        if (cnt >= MAX_ROOT_ACTIONS) break;
      }
      if (cnt >= MAX_ROOT_ACTIONS) break;
    }
  }

  if (cnt == 0) cnt = 1;
  if (cnt == 1 && g_pendingKind == 0 && (g_myUsedInit & 1) != 0) {
    // 极端兜底：至少保证输出某个合法类型（选 type1 如果还没用过，否则退回 type2..）
    // 由于这里已枚举，理应不会落到这。兜底返回 0。
    root_actions[0] = pack_play1(0);
  }
  return cnt;
}

// --------- root code -> output string --------------------------------------
function idx_to_char(i: i32): string {
  return String.fromCharCode(65 + i);
}

function format_action(code: i32): string {
  const k = act_kind(code);
  if (g_pendingKind == 3 && k == 5) {
    const idx = (code >> 8) & 255;
    return "-" + idx_to_char(idx);
  }
  if (g_pendingKind == 4 && k == 6) {
    const side = (code >> 8) & 255;
    if (side == 0) {
      return "-" + idx_to_char(g_pendingLeft0) + idx_to_char(g_pendingLeft1);
    } else {
      return "-" + idx_to_char(g_pendingRight0) + idx_to_char(g_pendingRight1);
    }
  }
  if (g_pendingKind == 0) {
    if (k == 1) {
      const idx = (code >> 8) & 255;
      return "1" + idx_to_char(idx);
    }
    if (k == 2) {
      const a = (code >> 8) & 15;
      const b = (code >> 12) & 15;
      return "2" + idx_to_char(a) + idx_to_char(b);
    }
    if (k == 3) {
      const a = (code >> 8) & 15;
      const b = (code >> 12) & 15;
      const c = (code >> 16) & 15;
      return "3" + idx_to_char(a) + idx_to_char(b) + idx_to_char(c);
    }
    if (k == 4) {
      const n0 = (code >> 8) & 15;
      const n1 = (code >> 12) & 15;
      const n2 = (code >> 16) & 15;
      const n3 = (code >> 20) & 15;
      return "4" + idx_to_char(n0) + idx_to_char(n1) + idx_to_char(n2) + idx_to_char(n3);
    }
  }
  return "1A"; // should not happen
}

// --------- determinization（当前轮未知：对手手牌 + deck + 对手 past type1 的 X）----
// 输出到 rollout 的局部变量（以参数传引用实现，避免 new）
function determinize_current_round(
  seed: u32,
  out_myHand: u32,
  out_oppHand: u32,
  out_deck: u32,
  out_myRegion: u32,
  out_oppRegion: u32
): void {
  rng_state = seed;

  // pool = FULL - (myHand + known myRegion + known myDiscard + known oppRegion + pending offered cards)
  let pool: u32 = FULL_PACK;
  pool = subtract_pack(pool, g_myHandPack);
  pool = subtract_pack(pool, g_myRegionKnown);
  pool = subtract_pack(pool, g_myDiscardKnown);
  pool = subtract_pack(pool, g_oppRegionKnown);

  if (g_pendingKind == 3) {
    pool = subtract_pack(pool, g_pendingGiftPack);
  } else if (g_pendingKind == 4) {
    pool = subtract_pack(pool, add_multiset_inc(g_pendingLeftPack, g_pendingRightPack));
  }

  const knownTotal = total_cards(pool);
  const needTotal = g_K_oppType1Unknown + g_D_oppType2DiscardUnknown + g_oppHandSize + g_deckLeftSize;
  if (knownTotal != needTotal) {
    // counts mismatch: 填充一个退化 determinization（仍可保证动作合法，但 rollout 可能异常）
    out_myHand = g_myHandPack;
    out_myRegion = g_myRegionKnown;
    out_oppHand = 0;
    out_deck = 0;
    out_oppRegion = g_oppRegionKnown;
    return;
  }

  let oppRegionExtra: u32 = 0;
  // 对手过去 type1 的未知 X：进入对手区域
  for (let i = 0; i < g_K_oppType1Unknown; i++) {
    const t = total_cards(pool);
    const pick = rand_below(t);
    const letter = draw_nth_letter(pool, pick);
    pool = addc(pool, letter, -1);
    oppRegionExtra = addc(oppRegionExtra, letter, 1);
  }

  // 对手过去 type2 的未知 X：已经弃掉（不进入区域）
  for (let i = 0; i < g_D_oppType2DiscardUnknown; i++) {
    const t2 = total_cards(pool);
    const pick2 = rand_below(t2);
    const letter2 = draw_nth_letter(pool, pick2);
    pool = addc(pool, letter2, -1);
  }

  // 对手当前手牌
  let oppHand: u32 = 0;
  for (let i = 0; i < g_oppHandSize; i++) {
    const t3 = total_cards(pool);
    const pick3 = rand_below(t3);
    const letter3 = draw_nth_letter(pool, pick3);
    pool = addc(pool, letter3, -1);
    oppHand = addc(oppHand, letter3, 1);
  }

  // deck
  let deck: u32 = 0;
  for (let i = 0; i < g_deckLeftSize; i++) {
    const t4 = total_cards(pool);
    const pick4 = rand_below(t4);
    const letter4 = draw_nth_letter(pool, pick4);
    pool = addc(pool, letter4, -1);
    deck = addc(deck, letter4, 1);
  }

  out_myHand = g_myHandPack;
  out_myRegion = g_myRegionKnown;
  out_oppRegion = add_multiset_inc(g_oppRegionKnown, oppRegionExtra);
  out_oppHand = oppHand;
  out_deck = deck;
}

// 由于 AssemblyScript “按值传参”无法直接 out 形参，我们改用全局 scratch 变量来承载 determinize 输出。
let sc_myHand: u32 = 0;
let sc_oppHand: u32 = 0;
let sc_deck: u32 = 0;
let sc_myRegion: u32 = 0;
let sc_oppRegion: u32 = 0;

function determinize_once(seed: u32): bool {
  rng_state = seed;
  let pool: u32 = FULL_PACK;
  pool = subtract_pack(pool, g_myHandPack);
  pool = subtract_pack(pool, g_myRegionKnown);
  pool = subtract_pack(pool, g_myDiscardKnown);
  pool = subtract_pack(pool, g_oppRegionKnown);

  if (g_pendingKind == 3) {
    pool = subtract_pack(pool, g_pendingGiftPack);
  } else if (g_pendingKind == 4) {
    pool = subtract_pack(pool, add_multiset_inc(g_pendingLeftPack, g_pendingRightPack));
  }

  const needTotal = g_K_oppType1Unknown + g_D_oppType2DiscardUnknown + g_oppHandSize + g_deckLeftSize;
  if (total_cards(pool) != needTotal) return false;

  let oppRegionExtra: u32 = 0;
  for (let i = 0; i < g_K_oppType1Unknown; i++) {
    const t = total_cards(pool);
    const pick = rand_below(t);
    const letter = draw_nth_letter(pool, pick);
    pool = addc(pool, letter, -1);
    oppRegionExtra = addc(oppRegionExtra, letter, 1);
  }
  for (let i = 0; i < g_D_oppType2DiscardUnknown; i++) {
    const t2 = total_cards(pool);
    const pick2 = rand_below(t2);
    const letter2 = draw_nth_letter(pool, pick2);
    pool = addc(pool, letter2, -1);
  }
  let oppHand: u32 = 0;
  for (let i = 0; i < g_oppHandSize; i++) {
    const t3 = total_cards(pool);
    const pick3 = rand_below(t3);
    const letter3 = draw_nth_letter(pool, pick3);
    pool = addc(pool, letter3, -1);
    oppHand = addc(oppHand, letter3, 1);
  }
  let deck: u32 = 0;
  for (let i = 0; i < g_deckLeftSize; i++) {
    const t4 = total_cards(pool);
    const pick4 = rand_below(t4);
    const letter4 = draw_nth_letter(pool, pick4);
    pool = addc(pool, letter4, -1);
    deck = addc(deck, letter4, 1);
  }

  sc_myHand = g_myHandPack;
  sc_myRegion = g_myRegionKnown;
  sc_oppRegion = add_multiset_inc(g_oppRegionKnown, oppRegionExtra);
  sc_oppHand = oppHand;
  sc_deck = deck;
  return true;
}

// --------- rollout：从根动作开始模拟到当前轮结束 ----------------------------
function rollout_with_root_action(rootCode: i32, seed: u32): f32 {
  if (!determinize_once(seed)) return 0.5;

  let myHand: u32 = sc_myHand;
  let oppHand: u32 = sc_oppHand;
  let deck: u32 = sc_deck;
  let myRegion: u32 = sc_myRegion;
  let oppRegion: u32 = sc_oppRegion;

  let myUsed: i32 = g_myUsedInit;
  let oppUsed: i32 = g_oppUsedInit;

  let pendingKind: i32 = g_pendingKind;
  let pendingProv: i32 = g_pendingProvPid;
  let pendingGift: u32 = g_pendingGiftPack;
  let pendingLeft: u32 = g_pendingLeftPack;
  let pendingRight: u32 = g_pendingRightPack;

  // 将根动作应用到状态中
  if (g_pendingKind != 0) {
    // rootCode 必是响应（-X 或 -AB），chooser 永远是 me
    const k = act_kind(rootCode);
    const chooserPid = 0;
    if (pendingKind == 3 && k == 5) {
      const pickLetter = (rootCode >> 8) & 255;
      // remaining = pendingGift - one(pickLetter)
      const remaining = addc(pendingGift, pickLetter, -1);
      myRegion = addc(myRegion, pickLetter, 1);
      oppRegion = add_multiset_inc(oppRegion, remaining);
      pendingKind = 0;
      pendingProv = 0;
    } else if (pendingKind == 4 && k == 6) {
      const side = (rootCode >> 8) & 255;
      const chosen = side == 0 ? pendingLeft : pendingRight;
      const other = side == 0 ? pendingRight : pendingLeft;
      myRegion = add_multiset_inc(myRegion, chosen);
      oppRegion = add_multiset_inc(oppRegion, other);
      pendingKind = 0;
      pendingProv = 0;
    } else {
      // fallback
      pendingKind = 0;
    }
  } else {
    // root normal action
    // active pid = me
    const k = act_kind(rootCode);
    if (k == 1) {
      const c = (rootCode >> 8) & 255;
      myHand = addc(myHand, c, -1);
      myRegion = addc(myRegion, c, 1);
      myUsed |= 1;
    } else if (k == 2) {
      const a = (rootCode >> 8) & 15;
      const b = (rootCode >> 12) & 15;
      myHand = addc(myHand, a, -1);
      myHand = addc(myHand, b, -1);
      myUsed |= 2;
    } else if (k == 3) {
      const a = (rootCode >> 8) & 15;
      const b = (rootCode >> 12) & 15;
      const c = (rootCode >> 16) & 15;
      myHand = addc(myHand, a, -1);
      myHand = addc(myHand, b, -1);
      myHand = addc(myHand, c, -1);
      myUsed |= 4;
      pendingKind = 3;
      pendingProv = 0;
      pendingGift = pack3(a, b, c);
    } else if (k == 4) {
      const n0 = (rootCode >> 8) & 15;
      const n1 = (rootCode >> 12) & 15;
      const n2 = (rootCode >> 16) & 15;
      const n3 = (rootCode >> 20) & 15;
      myHand = addc(myHand, n0, -1);
      myHand = addc(myHand, n1, -1);
      myHand = addc(myHand, n2, -1);
      myHand = addc(myHand, n3, -1);
      myUsed |= 8;
      pendingKind = 4;
      pendingProv = 0;
      pendingLeft = pack2(n0, n1);
      pendingRight = pack2(n2, n3);
    } else {
      // invalid code -> return neutral
      return 0.5;
    }
  }

  // active pid：当 pendingKind==0 时，为下一次 normal action 的行动者
  // 如果刚刚打出 3/4，则 pendingKind!=0，active 会在 response 后设为 chooser
  let active: i32 = g_pendingKind != 0 ? 0 : 1; // pending=0 时根动作已经由我方执行完，下一次行动轮到对手
  if (g_pendingKind != 0) active = 0; // 响应后下一次行动由我方

  // rollout loop：只推演当前轮到 usedAll=15 且 pendingKind=0
  let steps = 0;
  while (steps++ < 64) {
    if (pendingKind == 0 && myUsed == 15 && oppUsed == 15) {
      // 轮结束：计算 region->board->judge
      const tmpBoard = g_baseBoard; // copy later (board in place allowed only if we revert; we won't)
      // 我们直接计算 boardAfter 比较，而不真的分配数组：
      // 对每个 i 比较 myRegion/oppRegion 并判定 winner；
      // 但 judge 需要 board array；我们用一个小 scratch 写回 g_baseBoardCopy。
      // 由于不能 new，这里用局部数组不行；我们复用 Int8Array scratch：
      // 为简单起见，这里使用一个固定全局 scratch：
      return judge_after_regions_myPerspective(myRegion, oppRegion, g_baseBoard, g_roundForJudge);
    }

    if (pendingKind != 0) {
      // 响应阶段
      const chooser = 1 - pendingProv;
      if (pendingKind == 3) {
        const t = total_cards(pendingGift);
        if (t <= 0) return 0.5;
        const pick = rand_below(t);
        const letter = draw_nth_letter(pendingGift, pick);
        const remaining = addc(pendingGift, letter, -1);
        if (chooser == 0) {
          myRegion = addc(myRegion, letter, 1);
          oppRegion = add_multiset_inc(oppRegion, remaining);
        } else {
          oppRegion = addc(oppRegion, letter, 1);
          myRegion = add_multiset_inc(myRegion, remaining);
        }
      } else {
        // pendingKind==4
        const side = rand_below(2);
        const chosen = side == 0 ? pendingLeft : pendingRight;
        const other = side == 0 ? pendingRight : pendingLeft;
        // chooser 拿走 chosen，其余 other 给 provider
        if (chooser == 0) {
          myRegion = add_multiset_inc(myRegion, chosen);
          oppRegion = add_multiset_inc(oppRegion, other);
        } else {
          oppRegion = add_multiset_inc(oppRegion, chosen);
          myRegion = add_multiset_inc(myRegion, other);
        }
      }
      pendingKind = 0;
      pendingProv = 0;
      active = chooser;
      continue;
    }

    // normal action：active 摸 1 张、再出 1/2/3/4（未用过）
    if (total_cards(deck) <= 0) return 0.5;
    const td = total_cards(deck);
    const pickd = rand_below(td);
    const letterd = draw_nth_letter(deck, pickd);
    deck = addc(deck, letterd, -1);
    if (active == 0) myHand = addc(myHand, letterd, 1);
    else oppHand = addc(oppHand, letterd, 1);

    // 选择一个合法行动类型（随机采样）
    let hand = active == 0 ? myHand : oppHand;
    let used = active == 0 ? myUsed : oppUsed;
    let availCnt = 0;
    let avail1: i32 = 0, avail2: i32 = 0, avail3: i32 = 0, avail4: i32 = 0;
    // 1
    if ((used & 1) == 0 && total_cards(hand) >= 1) avail1 = 1, availCnt++;
    // 2
    if ((used & 2) == 0 && total_cards(hand) >= 2) avail2 = 2, availCnt++;
    // 3
    if ((used & 4) == 0 && total_cards(hand) >= 3) avail3 = 3, availCnt++;
    // 4
    if ((used & 8) == 0 && total_cards(hand) >= 4) avail4 = 4, availCnt++;
    if (availCnt == 0) return 0.5;

    let pickTyp = 1;
    const rtyp = rand_below(availCnt);
    if (rtyp == 0) {
      pickTyp = (avail1 != 0 ? 1 : 2);
    }

    // 更安全：把 avail 类型写入数组（常量开销，非 new）
    let tcnt = 0;
    if ((used & 1) == 0 && total_cards(hand) >= 1) cand_buf[tcnt++] = 1;
    if ((used & 2) == 0 && total_cards(hand) >= 2) cand_buf[tcnt++] = 2;
    if ((used & 4) == 0 && total_cards(hand) >= 3) cand_buf[tcnt++] = 3;
    if ((used & 8) == 0 && total_cards(hand) >= 4) cand_buf[tcnt++] = 4;
    pickTyp = cand_buf[rand_below(tcnt)];

    // 执行动作：根据 pickTyp 采样具体牌集合
    if (active == 0) {
      // my
      if (pickTyp == 1) {
        const t1 = total_cards(myHand);
        const p1 = rand_below(t1);
        const c1 = draw_nth_letter(myHand, p1);
        myHand = addc(myHand, c1, -1);
        myRegion = addc(myRegion, c1, 1);
        myUsed |= 1;
        active = 1;
      } else if (pickTyp == 2) {
        let h2 = myHand;
        const t2 = total_cards(h2);
        const p2a = rand_below(t2);
        const c2a = draw_nth_letter(h2, p2a);
        h2 = addc(h2, c2a, -1);
        const t2b = total_cards(h2);
        const p2b = rand_below(t2b);
        const c2b = draw_nth_letter(h2, p2b);
        h2 = addc(h2, c2b, -1);
        myHand = h2;
        myUsed |= 2;
        active = 1;
      } else if (pickTyp == 3) {
        let h3 = myHand;
        // sample 3 cards sequentially
        const t3a = total_cards(h3);
        const p3a = rand_below(t3a);
        const a = draw_nth_letter(h3, p3a);
        h3 = addc(h3, a, -1);
        const t3b = total_cards(h3);
        const p3b = rand_below(t3b);
        const b = draw_nth_letter(h3, p3b);
        h3 = addc(h3, b, -1);
        const t3c = total_cards(h3);
        const p3c = rand_below(t3c);
        const c = draw_nth_letter(h3, p3c);
        h3 = addc(h3, c, -1);
        myHand = h3;
        myUsed |= 4;
        pendingKind = 3;
        pendingProv = 0;
        pendingGift = pack3(a, b, c);
        // active will be set after response
      } else {
        let h4 = myHand;
        // sample 4 cards sequentially, first two -> left group
        const t4a = total_cards(h4);
        const p4a = rand_below(t4a);
        const n0 = draw_nth_letter(h4, p4a);
        h4 = addc(h4, n0, -1);
        const t4b = total_cards(h4);
        const p4b = rand_below(t4b);
        const n1 = draw_nth_letter(h4, p4b);
        h4 = addc(h4, n1, -1);
        const t4c = total_cards(h4);
        const p4c = rand_below(t4c);
        const n2 = draw_nth_letter(h4, p4c);
        h4 = addc(h4, n2, -1);
        const t4d = total_cards(h4);
        const p4d = rand_below(t4d);
        const n3 = draw_nth_letter(h4, p4d);
        h4 = addc(h4, n3, -1);
        myHand = h4;
        myUsed |= 8;
        pendingKind = 4;
        pendingProv = 0;
        pendingLeft = pack2(n0, n1);
        pendingRight = pack2(n2, n3);
      }
    } else {
      // opp
      if (pickTyp == 1) {
        const t1o = total_cards(oppHand);
        const p1o = rand_below(t1o);
        const c1o = draw_nth_letter(oppHand, p1o);
        oppHand = addc(oppHand, c1o, -1);
        oppRegion = addc(oppRegion, c1o, 1);
        oppUsed |= 1;
        active = 0;
      } else if (pickTyp == 2) {
        let h2o = oppHand;
        const t2o = total_cards(h2o);
        const p2oa = rand_below(t2o);
        const c2oa = draw_nth_letter(h2o, p2oa);
        h2o = addc(h2o, c2oa, -1);
        const t2ob = total_cards(h2o);
        const p2ob = rand_below(t2ob);
        const c2ob = draw_nth_letter(h2o, p2ob);
        h2o = addc(h2o, c2ob, -1);
        oppHand = h2o;
        oppUsed |= 2;
        active = 0;
      } else if (pickTyp == 3) {
        let h3o = oppHand;
        const t3oa = total_cards(h3o);
        const p3oa = rand_below(t3oa);
        const a3 = draw_nth_letter(h3o, p3oa);
        h3o = addc(h3o, a3, -1);
        const t3ob = total_cards(h3o);
        const p3ob = rand_below(t3ob);
        const b3 = draw_nth_letter(h3o, p3ob);
        h3o = addc(h3o, b3, -1);
        const t3oc = total_cards(h3o);
        const p3oc = rand_below(t3oc);
        const c3 = draw_nth_letter(h3o, p3oc);
        h3o = addc(h3o, c3, -1);
        oppHand = h3o;
        oppUsed |= 4;
        pendingKind = 3;
        pendingProv = 1;
        pendingGift = pack3(a3, b3, c3);
      } else {
        let h4o = oppHand;
        const t4oa = total_cards(h4o);
        const p4oa = rand_below(t4oa);
        const n0o = draw_nth_letter(h4o, p4oa);
        h4o = addc(h4o, n0o, -1);
        const t4ob = total_cards(h4o);
        const p4ob = rand_below(t4ob);
        const n1o = draw_nth_letter(h4o, p4ob);
        h4o = addc(h4o, n1o, -1);
        const t4oc = total_cards(h4o);
        const p4oc = rand_below(t4oc);
        const n2o = draw_nth_letter(h4o, p4oc);
        h4o = addc(h4o, n2o, -1);
        const t4od = total_cards(h4o);
        const p4od = rand_below(t4od);
        const n3o = draw_nth_letter(h4o, p4od);
        h4o = addc(h4o, n3o, -1);
        oppHand = h4o;
        oppUsed |= 8;
        pendingKind = 4;
        pendingProv = 1;
        pendingLeft = pack2(n0o, n1o);
        pendingRight = pack2(n2o, n3o);
      }
    }
  }

  // 若步数超出，返回中性值
  return 0.5;
}

function judge_after_regions_myPerspective(myRegion: u32, oppRegion: u32, baseBoard: Int8Array, round: i32): f32 {
  // 根据规则：倾心标记逐项更新到 1/-1/保留 base
  // 并在更新后计算胜负。
  // 我们这里直接构造一个临时 board array 到 scratch（全局复用）避免 new。
  for (let i = 0; i < 7; i++) {
    const myCnt = getc(myRegion, i);
    const oppCnt = getc(oppRegion, i);
    if (myCnt > oppCnt) g_tmpBoard[i] = 1;
    else if (myCnt < oppCnt) g_tmpBoard[i] = -1;
    else g_tmpBoard[i] = baseBoard[i];
  }

  const j = judge_by_board_myPerspective(g_tmpBoard, round);
  if (j == 1) return 1.0 as f32;
  if (j == -1) return 0.0 as f32;
  if (j == 2) return 0.5 as f32;
  return 0.5 as f32;
}

// 全局 scratch board，避免每次 judge 分配
let g_tmpBoard: Int8Array = new Int8Array(7);

// --------- 主入口 ------------------------------------------------------------
export function hanamikoji_action(history_str: string, cards_str: string, board: Int8Array): string {
  const start = Date.now();
  rng_state ^= u32(start) ^ u32(cards_str.length * 131);

  // 解析根状态
  const ok = parse_root_state(history_str, cards_str, board);
  if (!ok) return "1A";

  // 构造 root actions
  const rootCnt = build_root_actions();
  if (rootCnt <= 0) return "1A";

  // 初始化统计
  for (let i = 0; i < rootCnt; i++) {
    root_visits[i] = 0;
    root_wins[i] = 0.0 as f32;
  }

  let totalVisits = 0;
  let iter = 0;

  while (true) {
    iter++;
    if ((iter & 31) == 0) {
      if (Date.now() - start > 1850) break;
    }

    // 选择一个 root action：UCB
    let bestI = 0;
    let bestU = -1e9 as f32;
    const logTerm = Math.log((totalVisits + 1) as f32) as f32;
    const c = 1.41 as f32;
    for (let i = 0; i < rootCnt; i++) {
      const v = root_visits[i];
      const w = root_wins[i];
      let q: f32 = 0.5 as f32;
      if (v > 0) q = w / f32(v);
      let u: f32;
      if (v == 0) {
        u = 1e9 as f32;
      } else {
        // 保持 f32 运算，避免 Math.sqrt 走 f64 导致隐式 f64->f32
        u = q + c * Mathf.sqrt(logTerm / f32(v));
      }
      if (u > bestU) {
        bestU = u;
        bestI = i;
      }
    }

    // rollout
    const chosenCode = root_actions[bestI];
    const seed = xorshift32() ^ u32(iter * 9973);
    const r = rollout_with_root_action(chosenCode, seed);
    root_visits[bestI] += 1;
    root_wins[bestI] += r;
    totalVisits++;
  }

  // 最终选择：访问次数最多
  let best = 0;
  let bv = root_visits[0];
  for (let i = 1; i < rootCnt; i++) {
    if (root_visits[i] > bv) {
      bv = root_visits[i];
      best = i;
    }
  }

  return format_action(root_actions[best]);
}
