/**
 * Hanamikoji — ISMCTS（节点池 SoA + 位编码 + XorShift）
 * MCTS 热路径无 new/string；解析与 format 仅在入口各执行一次。
 */

import { Date } from "date";

const FULL_PACK: u32 = 0x22233345;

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

const SCORE: i8[] = [2, 2, 2, 3, 3, 4, 5];
const TIER: i8[] = [1, 1, 1, 2, 2, 3, 4];

function judge_board_p1(boardP1: Int8Array, round: i32): i32 {
  let p1Score = 0, p2Score = 0, p1Count = 0, p2Count = 0;
  let p1Ht = 0, p2Ht = 0;
  for (let i = 0; i < 7; i++) {
    const v = boardP1[i];
    if (v == 1) {
      p1Score += SCORE[i];
      p1Count++;
      if (TIER[i] > p1Ht) p1Ht = TIER[i];
    } else if (v == -1) {
      p2Score += SCORE[i];
      p2Count++;
      if (TIER[i] > p2Ht) p2Ht = TIER[i];
    }
  }
  if (p1Score >= 11) return 1;
  if (p2Score >= 11) return -1;
  if (p1Count >= 4 && p2Score < 11) return 1;
  if (p2Count >= 4 && p1Score < 11) return -1;
  if (round < 3) return 0;
  if (p1Score != p2Score) return p1Score > p2Score ? 1 : -1;
  if (p1Ht != p2Ht) return p1Ht > p2Ht ? 1 : -1;
  return 2;
}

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
  if (n <= 1) return 0;
  return i32(xorshift32() % u32(n));
}

function draw_nth_from_pack(p: u32, idx: i32): i32 {
  let cur = 0;
  for (let i = 0; i < 7; i++) {
    const c = getc(p, i);
    if (idx < cur + c) return i;
    cur += c;
  }
  return 0;
}

function remove_one_of(p: u32, card: i32): u32 {
  return addc(p, card, -1);
}

function add_multiset(dst: u32, src: u32): u32 {
  let x = dst;
  for (let i = 0; i < 7; i++) x = addc(x, i, getc(src, i));
  return x;
}

const MAX_NODES: i32 = 500000;
const MAX_LEGAL: i32 = 400;
const MAX_PATH: i32 = 200;

const na_action = new StaticArray<i32>(MAX_NODES);
const na_visits = new StaticArray<i32>(MAX_NODES);
const na_wins = new StaticArray<f32>(MAX_NODES);
const na_parent = new StaticArray<i32>(MAX_NODES);
const na_first_child = new StaticArray<i32>(MAX_NODES);
const na_next_sibling = new StaticArray<i32>(MAX_NODES);
const na_player = new StaticArray<i8>(MAX_NODES);

let node_cursor: i32 = 0;

function reset_memory_pool(): void {
  node_cursor = 0;
}

function allocate_node(action: i32, parent: i32, pl: i8): i32 {
  const idx = node_cursor;
  if (idx >= MAX_NODES) return -1;
  node_cursor++;
  na_action[idx] = action;
  na_visits[idx] = 0;
  na_wins[idx] = 0;
  na_parent[idx] = parent;
  na_first_child[idx] = -1;
  na_next_sibling[idx] = -1;
  na_player[idx] = pl;
  if (parent >= 0) {
    const fc = na_first_child[parent];
    na_next_sibling[idx] = fc;
    na_first_child[parent] = idx;
  }
  return idx;
}

function find_child_with_action(parent: i32, action: i32): i32 {
  let c = na_first_child[parent];
  while (c >= 0) {
    if (na_action[c] == action) return c;
    c = na_next_sibling[c];
  }
  return -1;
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
@inline function pack_ch3(i: i32): i32 {
  return 5 | (i << 8);
}
@inline function pack_ch4(side: i32): i32 {
  return 6 | (side << 8);
}

@inline function act_kind(a: i32): i32 {
  return a & 255;
}

let g_boardP1: Int8Array = new Int8Array(7);
let g_match_round: i32 = 1;
let g_start: i32 = 0;

let g_hand0: u32 = 0;
let g_hand1: u32 = 0;
let g_pub0: u32 = 0;
let g_pub1: u32 = 0;
let g_sec0: u32 = 0;
let g_sec1: u32 = 0;
let g_deck: u32 = 0;
let g_used0: i32 = 0;
let g_used1: i32 = 0;
let g_pending: i32 = 0;
let g_pendProv: i32 = 0;
let g_pend3: u32 = 0;
let g_pendL: u32 = 0;
let g_pendR: u32 = 0;
let g_active: i32 = 0;
let g_myPid: i32 = 0;

const legal_buf = new StaticArray<i32>(MAX_LEGAL);
let legal_cnt: i32 = 0;

function board_to_p1_view(boardMe: Int8Array, myPid: i32, out: Int8Array): void {
  for (let i = 0; i < 7; i++) {
    out[i] = myPid == 0 ? boardMe[i] : -boardMe[i];
  }
}

function update_board_from_areas(): void {
  for (let i = 0; i < 7; i++) {
    const a0 = getc(g_pub0, i) + getc(g_sec0, i);
    const a1 = getc(g_pub1, i) + getc(g_sec1, i);
    if (a0 > a1) g_boardP1[i] = 1;
    else if (a0 < a1) g_boardP1[i] = -1;
    else g_boardP1[i] = 0;
  }
}

function remove_cards_from(h: u32, a: i32, b: i32, c: i32, d: i32, n: i32): u32 {
  let x = h;
  if (n >= 1) x = addc(x, a, -1);
  if (n >= 2) x = addc(x, b, -1);
  if (n >= 3) x = addc(x, c, -1);
  if (n >= 4) x = addc(x, d, -1);
  return x;
}

function can_take(h: u32, a: i32, b: i32, c: i32, d: i32, n: i32): bool {
  if (n >= 1 && getc(h, a) <= 0) return false;
  if (n >= 2 && getc(h, b) <= 0) return false;
  if (n >= 3 && getc(h, c) <= 0) return false;
  if (n >= 4 && getc(h, d) <= 0) return false;
  return true;
}

function draw_one_card(): void {
  const t = total_cards(g_deck);
  if (t <= 0) return;
  const pick = rand_below(t);
  const card = draw_nth_from_pack(g_deck, pick);
  g_deck = remove_one_of(g_deck, card);
  if (g_active == 0) g_hand0 = addc(g_hand0, card, 1);
  else g_hand1 = addc(g_hand1, card, 1);
}

function has_action(pid: i32, typ: i32): bool {
  const bit = 1 << (typ - 1);
  return ((pid == 0 ? g_used0 : g_used1) & bit) == 0;
}

function use_action(pid: i32, typ: i32): void {
  const bit = 1 << (typ - 1);
  if (pid == 0) g_used0 |= bit;
  else g_used1 |= bit;
}

function apply_gift_resolve(chooser: i32, letter: i32): void {
  const rest = remove_one_of(g_pend3, letter);
  if (chooser == 0) {
    g_pub0 = addc(g_pub0, letter, 1);
    g_pub1 = add_multiset(g_pub1, rest);
  } else {
    g_pub1 = addc(g_pub1, letter, 1);
    g_pub0 = add_multiset(g_pub0, rest);
  }
  g_pending = 0;
  g_active = chooser;
}

function apply_compete_resolve(chooser: i32, side: i32): void {
  const chosen = side == 0 ? g_pendL : g_pendR;
  const other = side == 0 ? g_pendR : g_pendL;
  if (chooser == 0) {
    g_pub0 = add_multiset(g_pub0, chosen);
    g_pub1 = add_multiset(g_pub1, other);
  } else {
    g_pub1 = add_multiset(g_pub1, chosen);
    g_pub0 = add_multiset(g_pub0, other);
  }
  g_pending = 0;
  g_active = chooser;
}

function apply_choice_code(code: i32): void {
  const k = act_kind(code);
  const chooser = 1 - g_pendProv;
  if (k == 5) {
    const idx = (code >> 8) & 255;
    let pick = -1;
    for (let i = 0; i < 7; i++) {
      const cnt = getc(g_pend3, i);
      for (let j = 0; j < cnt; j++) {
        pick++;
        if (pick == idx) {
          apply_gift_resolve(chooser, i);
          return;
        }
      }
    }
  } else if (k == 6) {
    const side = (code >> 8) & 255;
    apply_compete_resolve(chooser, side);
  }
}

function apply_normal_type(pid: i32, typ: i32, a: i32, b: i32, c: i32, d: i32): void {
  if (typ == 1) {
    if (pid == 0) {
      g_hand0 = remove_one_of(g_hand0, a);
      g_sec0 = addc(g_sec0, a, 1);
    } else {
      g_hand1 = remove_one_of(g_hand1, a);
      g_sec1 = addc(g_sec1, a, 1);
    }
    use_action(pid, 1);
    g_active = 1 - pid;
  } else if (typ == 2) {
    if (pid == 0) g_hand0 = remove_cards_from(g_hand0, a, b, 0, 0, 2);
    else g_hand1 = remove_cards_from(g_hand1, a, b, 0, 0, 2);
    use_action(pid, 2);
    g_active = 1 - pid;
  } else if (typ == 3) {
    if (pid == 0) g_hand0 = remove_cards_from(g_hand0, a, b, c, 0, 3);
    else g_hand1 = remove_cards_from(g_hand1, a, b, c, 0, 3);
    use_action(pid, 3);
    g_pending = 3;
    g_pendProv = pid;
    g_pend3 = setc(setc(setc(0, a, 1), b, 1), c, 1);
  } else if (typ == 4) {
    if (pid == 0) g_hand0 = remove_cards_from(g_hand0, a, b, c, d, 4);
    else g_hand1 = remove_cards_from(g_hand1, a, b, c, d, 4);
    use_action(pid, 4);
    g_pending = 4;
    g_pendProv = pid;
    g_pendL = setc(setc(0, a, 1), b, 1);
    g_pendR = setc(setc(0, c, 1), d, 1);
  }
}

function apply_packed_play(code: i32): void {
  const k = act_kind(code);
  const pid = g_active;
  if (k == 1) apply_normal_type(pid, 1, (code >> 8) & 255, 0, 0, 0);
  else if (k == 2)
    apply_normal_type(pid, 2, (code >> 8) & 15, (code >> 12) & 15, 0, 0);
  else if (k == 3)
    apply_normal_type(pid, 3, (code >> 8) & 15, (code >> 12) & 15, (code >> 16) & 15, 0);
  else if (k == 4)
    apply_normal_type(
      pid,
      4,
      (code >> 8) & 15,
      (code >> 12) & 15,
      (code >> 16) & 15,
      (code >> 20) & 15
    );
}

function round_local_finished(): bool {
  return g_used0 == 15 && g_used1 == 15 && g_pending == 0;
}

function match_terminal_value_for_me(): f32 {
  const j = judge_board_p1(g_boardP1, g_match_round >= 3 ? 3 : g_match_round);
  if (j == 2) return 0.5;
  if (j == 0) return 0.45;
  if (g_myPid == 0) {
    if (j == 1) return 1.0;
    return 0.0;
  } else {
    if (j == -1) return 1.0;
    return 0.0;
  }
}

function start_new_round_after_scoring(): void {
  update_board_from_areas();
  const j = judge_board_p1(g_boardP1, g_match_round);
  if (j == 1 || j == -1 || j == 2) {
    g_match_round = 99;
    return;
  }
  if (g_match_round >= 3) {
    g_match_round = 99;
    return;
  }
  g_match_round++;
  g_start = 1 - g_start;
  g_hand0 = 0;
  g_hand1 = 0;
  g_pub0 = 0;
  g_pub1 = 0;
  g_sec0 = 0;
  g_sec1 = 0;
  g_used0 = 0;
  g_used1 = 0;
  g_pending = 0;
  g_deck = FULL_PACK;
  const bi = rand_below(21);
  g_deck = remove_one_of(g_deck, bi);
  g_active = g_start;
  for (let k = 0; k < 6; k++) draw_one_card();
  g_active = 1 - g_start;
  for (let k = 0; k < 6; k++) draw_one_card();
  g_active = g_start;
}

function sim_step(code: i32): void {
  const k = act_kind(code);
  if (k == 5 || k == 6) {
    apply_choice_code(code);
    return;
  }
  if (g_pending == 0) draw_one_card();
  apply_packed_play(code);
  if (g_pending == 3 || g_pending == 4) g_active = 1 - g_pendProv;
}

function enumerate_moves(forRootPlayer: bool): void {
  legal_cnt = 0;
  if (g_pending != 0) {
    const chooser = 1 - g_pendProv;
    if (forRootPlayer && chooser != g_myPid) return;
    if (g_pending == 3) {
      let idx = 0;
      for (let i = 0; i < 7; i++) {
        const cnt = getc(g_pend3, i);
        for (let j = 0; j < cnt; j++) {
          legal_buf[legal_cnt++] = pack_ch3(idx);
          idx++;
        }
      }
    } else {
      legal_buf[legal_cnt++] = pack_ch4(0);
      legal_buf[legal_cnt++] = pack_ch4(1);
    }
    return;
  }
  const pid = g_active;
  if (forRootPlayer && pid != g_myPid) return;
  for (let typ = 1; typ <= 4; typ++) {
    if (!has_action(pid, typ)) continue;
    const h = pid == 0 ? g_hand0 : g_hand1;
    if (typ == 1) {
      for (let c = 0; c < 7; c++) {
        if (getc(h, c) <= 0) continue;
        legal_buf[legal_cnt++] = pack_play1(c);
      }
    } else if (typ == 2) {
      for (let a = 0; a < 7; a++) {
        for (let b = a; b < 7; b++) {
          if (a == b) {
            if (getc(h, a) < 2) continue;
          } else {
            if (getc(h, a) < 1 || getc(h, b) < 1) continue;
          }
          legal_buf[legal_cnt++] = pack_play2(a, b);
        }
      }
    } else if (typ == 3) {
      for (let a = 0; a < 7; a++) {
        for (let b = a; b < 7; b++) {
          for (let c = b; c < 7; c++) {
            let ok = true;
            if (a == b && b == c) {
              if (getc(h, a) < 3) ok = false;
            } else if (a == b) {
              if (getc(h, a) < 2 || getc(h, c) < 1) ok = false;
            } else if (b == c) {
              if (getc(h, a) < 1 || getc(h, b) < 2) ok = false;
            } else {
              if (getc(h, a) < 1 || getc(h, b) < 1 || getc(h, c) < 1) ok = false;
            }
            if (!ok) continue;
            legal_buf[legal_cnt++] = pack_play3(a, b, c);
          }
        }
      }
    } else {
      for (let n0 = 0; n0 < 7; n0++) {
        for (let n1 = 0; n1 < 7; n1++) {
          for (let n2 = 0; n2 < 7; n2++) {
            for (let n3 = 0; n3 < 7; n3++) {
              if (!can_take(h, n0, n1, n2, n3, 4)) continue;
              legal_buf[legal_cnt++] = pack_play4(n0, n1, n2, n3);
            }
          }
        }
      }
    }
  }
}

function enumerate_moves_any(): void {
  legal_cnt = 0;
  if (g_pending != 0) {
    if (g_pending == 3) {
      let idx = 0;
      for (let i = 0; i < 7; i++) {
        const cnt = getc(g_pend3, i);
        for (let j = 0; j < cnt; j++) {
          legal_buf[legal_cnt++] = pack_ch3(idx);
          idx++;
        }
      }
    } else {
      legal_buf[legal_cnt++] = pack_ch4(0);
      legal_buf[legal_cnt++] = pack_ch4(1);
    }
    return;
  }
  const pid = g_active;
  for (let typ = 1; typ <= 4; typ++) {
    if (!has_action(pid, typ)) continue;
    const h = pid == 0 ? g_hand0 : g_hand1;
    if (typ == 1) {
      for (let c = 0; c < 7; c++) {
        if (getc(h, c) <= 0) continue;
        legal_buf[legal_cnt++] = pack_play1(c);
      }
    } else if (typ == 2) {
      for (let a = 0; a < 7; a++) {
        for (let b = a; b < 7; b++) {
          if (a == b) {
            if (getc(h, a) < 2) continue;
          } else {
            if (getc(h, a) < 1 || getc(h, b) < 1) continue;
          }
          legal_buf[legal_cnt++] = pack_play2(a, b);
        }
      }
    } else if (typ == 3) {
      for (let a = 0; a < 7; a++) {
        for (let b = a; b < 7; b++) {
          for (let c = b; c < 7; c++) {
            let ok = true;
            if (a == b && b == c) {
              if (getc(h, a) < 3) ok = false;
            } else if (a == b) {
              if (getc(h, a) < 2 || getc(h, c) < 1) ok = false;
            } else if (b == c) {
              if (getc(h, a) < 1 || getc(h, b) < 2) ok = false;
            } else {
              if (getc(h, a) < 1 || getc(h, b) < 1 || getc(h, c) < 1) ok = false;
            }
            if (!ok) continue;
            legal_buf[legal_cnt++] = pack_play3(a, b, c);
          }
        }
      }
    } else {
      for (let n0 = 0; n0 < 7; n0++) {
        for (let n1 = 0; n1 < 7; n1++) {
          for (let n2 = 0; n2 < 7; n2++) {
            for (let n3 = 0; n3 < 7; n3++) {
              if (!can_take(h, n0, n1, n2, n3, 4)) continue;
              legal_buf[legal_cnt++] = pack_play4(n0, n1, n2, n3);
            }
          }
        }
      }
    }
  }
}

function char_idx(ch: i32): i32 {
  if (ch >= 65 && ch <= 71) return ch - 65;
  return -1;
}

function parse_cards(s: string): u32 {
  let p: u32 = 0;
  for (let i = 0; i < s.length; i++) {
    const c = char_idx(s.charCodeAt(i));
    if (c >= 0) p = addc(p, c, 1);
  }
  return p;
}

function remove_unknown_one(h: u32): u32 {
  for (let i = 0; i < 7; i++) {
    if (getc(h, i) > 0) return addc(h, i, -1);
  }
  return h;
}

function simulate_history_attempt(
  segs: Array<string>,
  myPid: i32,
  targetHand: u32,
  startPl: i32,
  seed: u32,
  boardP1: Int8Array,
  matchRound: i32
): bool {
  rng_state = seed;
  g_myPid = myPid;
  g_match_round = matchRound;
  g_start = startPl;
  g_active = startPl;
  g_used0 = 0;
  g_used1 = 0;
  g_pending = 0;
  g_pub0 = 0;
  g_pub1 = 0;
  g_sec0 = 0;
  g_sec1 = 0;
  for (let i = 0; i < 7; i++) g_boardP1[i] = boardP1[i];

  let d = FULL_PACK;
  const bi = rand_below(21);
  d = remove_one_of(d, bi);
  let h0: u32 = 0;
  let h1: u32 = 0;
  for (let k = 0; k < 6; k++) {
    const t = total_cards(d);
    const pick = rand_below(t);
    const c = draw_nth_from_pack(d, pick);
    d = remove_one_of(d, c);
    h0 = addc(h0, c, 1);
  }
  for (let k = 0; k < 6; k++) {
    const t = total_cards(d);
    const pick = rand_below(t);
    const c = draw_nth_from_pack(d, pick);
    d = remove_one_of(d, c);
    h1 = addc(h1, c, 1);
  }
  g_hand0 = h0;
  g_hand1 = h1;
  g_deck = d;

  for (let si = 0; si < segs.length; si++) {
    let seg = segs[si];
    if (seg.length == 0) continue;

    if (g_pending != 0) {
      if (seg.charCodeAt(0) != 45) return false;
      const tail = seg.substring(1);
      if (g_pending == 3) {
        if (tail.length != 1) return false;
        const letter = char_idx(tail.charCodeAt(0));
        let idx = 0;
        let found = false;
        for (let i = 0; i < 7; i++) {
          const cnt = getc(g_pend3, i);
          for (let j = 0; j < cnt; j++) {
            if (i == letter) {
              apply_choice_code(pack_ch3(idx));
              found = true;
              break;
            }
            idx++;
          }
          if (found) break;
        }
        if (!found) return false;
      } else {
        if (tail.length != 2) return false;
        const c0 = char_idx(tail.charCodeAt(0));
        const c1 = char_idx(tail.charCodeAt(1));
        let s0 = 0;
        if (getc(g_pendL, c0) > 0) s0++;
        if (getc(g_pendL, c1) > 0) s0++;
        const side = s0 == 2 ? 0 : 1;
        apply_choice_code(pack_ch4(side));
      }
      continue;
    }

    const ds = seg.indexOf("-");
    let main = ds >= 0 ? seg.substring(0, ds) : seg;
    let extra = ds >= 0 ? seg.substring(ds + 1) : "";
    if (main.length < 2) return false;

    if (g_pending == 0) draw_one_card();

    const typ = main.charCodeAt(0) - 48;
    const actor = g_active;
    const pid = actor;

    if (typ == 1) {
      const ch = main.charCodeAt(1);
      if (ch != 88) {
        const c = char_idx(ch);
        if (pid == 0) g_hand0 = remove_one_of(g_hand0, c);
        else g_hand1 = remove_one_of(g_hand1, c);
        if (pid == 0) g_sec0 = addc(g_sec0, c, 1);
        else g_sec1 = addc(g_sec1, c, 1);
      } else {
        if (pid == 0) g_hand0 = remove_unknown_one(g_hand0);
        else g_hand1 = remove_unknown_one(g_hand1);
      }
      use_action(pid, 1);
      g_active = 1 - actor;
    } else if (typ == 2) {
      for (let k = 1; k < main.length; k++) {
        const ch = main.charCodeAt(k);
        if (ch != 88) {
          const c = char_idx(ch);
          if (pid == 0) g_hand0 = remove_one_of(g_hand0, c);
          else g_hand1 = remove_one_of(g_hand1, c);
        } else {
          if (pid == 0) g_hand0 = remove_unknown_one(g_hand0);
          else g_hand1 = remove_unknown_one(g_hand1);
        }
      }
      use_action(pid, 2);
      g_active = 1 - actor;
    } else if (typ == 3) {
      const body = main.substring(1);
      if (body.length != 3) return false;
      const a = char_idx(body.charCodeAt(0));
      const b = char_idx(body.charCodeAt(1));
      const c2 = char_idx(body.charCodeAt(2));
      if (pid == 0) g_hand0 = remove_cards_from(g_hand0, a, b, c2, 0, 3);
      else g_hand1 = remove_cards_from(g_hand1, a, b, c2, 0, 3);
      use_action(pid, 3);
      g_pend3 = setc(setc(setc(0, a, 1), b, 1), c2, 1);
      g_pendProv = pid;
      g_pending = 3;
      if (extra.length == 1) {
        const letter = char_idx(extra.charCodeAt(0));
        let idx = 0;
        let ok = false;
        for (let i = 0; i < 7; i++) {
          const cnt = getc(g_pend3, i);
          for (let j = 0; j < cnt; j++) {
            if (i == letter) {
              apply_choice_code(pack_ch3(idx));
              ok = true;
              break;
            }
            idx++;
          }
          if (ok) break;
        }
        if (!ok) return false;
      } else g_active = 1 - pid;
    } else if (typ == 4) {
      const body = main.substring(1);
      if (body.length != 4) return false;
      const n0 = char_idx(body.charCodeAt(0));
      const n1 = char_idx(body.charCodeAt(1));
      const n2 = char_idx(body.charCodeAt(2));
      const n3 = char_idx(body.charCodeAt(3));
      if (pid == 0) g_hand0 = remove_cards_from(g_hand0, n0, n1, n2, n3, 4);
      else g_hand1 = remove_cards_from(g_hand1, n0, n1, n2, n3, 4);
      use_action(pid, 4);
      g_pendL = setc(setc(0, n0, 1), n1, 1);
      g_pendR = setc(setc(0, n2, 1), n3, 1);
      g_pendProv = pid;
      g_pending = 4;
      if (extra.length == 2) {
        const c0 = char_idx(extra.charCodeAt(0));
        const c1 = char_idx(extra.charCodeAt(1));
        let s0 = 0;
        if (getc(g_pendL, c0) > 0) s0++;
        if (getc(g_pendL, c1) > 0) s0++;
        const side = s0 == 2 ? 0 : 1;
        apply_choice_code(pack_ch4(side));
      } else g_active = 1 - pid;
    } else return false;

  }

  const hm = myPid == 0 ? g_hand0 : g_hand1;
  return hm == targetHand;
}

function infer_match_round(boardMe: Int8Array): i32 {
  let nz = 0;
  for (let i = 0; i < 7; i++) {
    if (boardMe[i] != 0) nz++;
  }
  if (nz <= 2) return 1;
  if (nz <= 5) return 2;
  return 3;
}

const SNAP_LEN: i32 = 7 + 20;
const snap_store = new StaticArray<i32>(SNAP_LEN);

function snapshot_write(): void {
  let o = 0;
  for (let i = 0; i < 7; i++) snap_store[o++] = g_boardP1[i];
  snap_store[o++] = g_match_round;
  snap_store[o++] = g_start;
  snap_store[o++] = i32(g_hand0);
  snap_store[o++] = i32(g_hand1);
  snap_store[o++] = i32(g_pub0);
  snap_store[o++] = i32(g_pub1);
  snap_store[o++] = i32(g_sec0);
  snap_store[o++] = i32(g_sec1);
  snap_store[o++] = i32(g_deck);
  snap_store[o++] = g_used0;
  snap_store[o++] = g_used1;
  snap_store[o++] = g_pending;
  snap_store[o++] = g_pendProv;
  snap_store[o++] = i32(g_pend3);
  snap_store[o++] = i32(g_pendL);
  snap_store[o++] = i32(g_pendR);
  snap_store[o++] = g_active;
  snap_store[o++] = g_myPid;
}

function snapshot_read(): void {
  let o = 0;
  for (let i = 0; i < 7; i++) g_boardP1[i] = i8(snap_store[o++]);
  g_match_round = snap_store[o++];
  g_start = snap_store[o++];
  g_hand0 = u32(snap_store[o++]);
  g_hand1 = u32(snap_store[o++]);
  g_pub0 = u32(snap_store[o++]);
  g_pub1 = u32(snap_store[o++]);
  g_sec0 = u32(snap_store[o++]);
  g_sec1 = u32(snap_store[o++]);
  g_deck = u32(snap_store[o++]);
  g_used0 = snap_store[o++];
  g_used1 = snap_store[o++];
  g_pending = snap_store[o++];
  g_pendProv = snap_store[o++];
  g_pend3 = u32(snap_store[o++]);
  g_pendL = u32(snap_store[o++]);
  g_pendR = u32(snap_store[o++]);
  g_active = snap_store[o++];
  g_myPid = snap_store[o++];
}

const path_nodes = new StaticArray<i32>(MAX_PATH);
let path_len: i32 = 0;

function rollout(): f32 {
  let steps = 0;
  while (steps++ < 6000) {
    const j = judge_board_p1(g_boardP1, g_match_round >= 3 ? 3 : g_match_round);
    if (g_match_round >= 99 || j == 1 || j == -1 || j == 2) return match_terminal_value_for_me();

    if (round_local_finished()) {
      update_board_from_areas();
      start_new_round_after_scoring();
      continue;
    }

    enumerate_moves_any();
    if (legal_cnt <= 0) return match_terminal_value_for_me();
    const c = legal_buf[rand_below(legal_cnt)];
    sim_step(c);
  }
  return 0.5;
}

function ucb_pick(parent: i32): i32 {
  let best = -1;
  let bestv = -1e10;
  const pv = na_visits[parent] > 0 ? f32(na_visits[parent]) : 1;
  const logp = Math.log(pv + 1) as f32;
  const c = 1.41 as f32;
  const atOpp = na_player[parent] == 1;
  for (let li = 0; li < legal_cnt; li++) {
    const a = legal_buf[li];
    const ch = find_child_with_action(parent, a);
    if (ch < 0) continue;
    const nv = na_visits[ch];
    const w = na_wins[ch];
    const q = nv > 0 ? w / f32(nv) : 0.5 as f32;
    const exploit = atOpp ? (1.0 as f32 - q) : q;
    const bonus = nv > 0 ? c * Math.sqrt(logp / f32(nv)) as f32 : 1e9 as f32;
    const u = exploit + bonus;
    if (u > bestv) {
      bestv = u;
      best = ch;
    }
  }
  return best;
}

function run_iteration(root: i32): void {
  snapshot_read();
  path_len = 0;
  path_nodes[path_len++] = root;
  let cur = root;
  let depth = 0;
  while (depth++ < 120) {
    const j = judge_board_p1(g_boardP1, g_match_round >= 3 ? 3 : g_match_round);
    if (g_match_round >= 99 || j == 1 || j == -1 || j == 2) break;

    if (round_local_finished()) {
      update_board_from_areas();
      start_new_round_after_scoring();
      continue;
    }

    enumerate_moves(true);
    if (legal_cnt <= 0) break;

    let unexpanded: i32 = -1;
    for (let i = 0; i < legal_cnt; i++) {
      const a = legal_buf[i];
      if (find_child_with_action(cur, a) < 0) {
        unexpanded = a;
        break;
      }
    }

    if (unexpanded >= 0) {
      sim_step(unexpanded);
      while (g_pending != 0) {
        enumerate_moves_any();
        sim_step(legal_buf[rand_below(legal_cnt)]);
      }
      const pl = i8(g_active == g_myPid ? 0 : 1);
      const child = allocate_node(unexpanded, cur, pl);
      if (child < 0) return;
      path_nodes[path_len++] = child;
      const r = rollout();
      for (let i = 0; i < path_len; i++) {
        const n = path_nodes[i];
        na_visits[n] += 1;
        na_wins[n] += r;
      }
      return;
    }

    const next = ucb_pick(cur);
    if (next < 0) break;
    const code = na_action[next];
    sim_step(code);
    while (g_pending != 0) {
      enumerate_moves_any();
      sim_step(legal_buf[rand_below(legal_cnt)]);
    }
    path_nodes[path_len++] = next;
    cur = next;
  }
  const r = rollout();
  for (let i = 0; i < path_len; i++) {
    const n = path_nodes[i];
    na_visits[n] += 1;
    na_wins[n] += r;
  }
}

function format_action(code: i32): string {
  const k = act_kind(code);
  if (k == 5) {
    const idx = (code >> 8) & 255;
    let pick = -1;
    for (let i = 0; i < 7; i++) {
      const cnt = getc(g_pend3, i);
      for (let j = 0; j < cnt; j++) {
        pick++;
        if (pick == idx) return "-" + String.fromCharCode(65 + i);
      }
    }
    return "-A";
  }
  if (k == 6) {
    const side = (code >> 8) & 255;
    if (side == 0) {
      let s = "-";
      for (let i = 0; i < 7; i++) {
        for (let t = 0; t < getc(g_pendL, i); t++) s += String.fromCharCode(65 + i);
      }
      return s;
    } else {
      let s = "-";
      for (let i = 0; i < 7; i++) {
        for (let t = 0; t < getc(g_pendR, i); t++) s += String.fromCharCode(65 + i);
      }
      return s;
    }
  }
  if (k == 1) return "1" + String.fromCharCode(65 + ((code >> 8) & 255));
  if (k == 2) {
    const a = (code >> 8) & 15;
    const b = (code >> 12) & 15;
    return "2" + String.fromCharCode(65 + a) + String.fromCharCode(65 + b);
  }
  if (k == 3) {
    const a = (code >> 8) & 15;
    const b = (code >> 12) & 15;
    const c = (code >> 16) & 15;
    return (
      "3" + String.fromCharCode(65 + a) + String.fromCharCode(65 + b) + String.fromCharCode(65 + c)
    );
  }
  if (k == 4) {
    const n0 = (code >> 8) & 15;
    const n1 = (code >> 12) & 15;
    const n2 = (code >> 16) & 15;
    const n3 = (code >> 20) & 15;
    return (
      "4" +
      String.fromCharCode(65 + n0) +
      String.fromCharCode(65 + n1) +
      String.fromCharCode(65 + n2) +
      String.fromCharCode(65 + n3)
    );
  }
  return "1A";
}

export function hanamikoji_action(history_str: string, cards_str: string, board: Int8Array): string {
  const t0 = Date.now();
  rng_state ^= u32(t0) ^ u32(cards_str.length * 131);

  const target = parse_cards(cards_str);
  const segs = history_str.split(" ");
  const boardP1work = new Int8Array(7);
  const mr = infer_match_round(board);

  let ok = false;
  for (let sp = 0; sp < 2; sp++) {
    for (let mp = 0; mp < 2; mp++) {
      board_to_p1_view(board, mp, boardP1work);
      for (let att = 0; att < 4000; att++) {
        const seed = xorshift32() ^ u32(att * 9973 + sp * 3 + mp * 11);
        if (simulate_history_attempt(segs, mp, target, sp, seed, boardP1work, mr)) {
          ok = true;
          break;
        }
      }
      if (ok) break;
    }
    if (ok) break;
  }

  if (!ok) {
    return "1A";
  }

  snapshot_write();
  reset_memory_pool();
  const root = allocate_node(-1, -1, 0);
  if (root < 0) return "1A";

  let it = 0;
  while (true) {
    it++;
    if ((it % 100) == 0 && Date.now() - t0 > 1850) break;
    snapshot_read();
    rng_state ^= xorshift32();
    run_iteration(root);
  }

  let best = -1;
  let bv = -1;
  let x = na_first_child[root];
  while (x >= 0) {
    if (na_visits[x] > bv) {
      bv = na_visits[x];
      best = x;
    }
    x = na_next_sibling[x];
  }
  if (best < 0) {
    snapshot_read();
    enumerate_moves(true);
    if (legal_cnt > 0) return format_action(legal_buf[0]);
    return "1A";
  }
  snapshot_read();
  return format_action(na_action[best]);
}

