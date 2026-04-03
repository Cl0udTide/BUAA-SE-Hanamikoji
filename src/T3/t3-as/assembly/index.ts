// 使用 AS 内置的 Map作为哈希表
const strategy_table = new Map<u64, Uint8Array>();

export const Uint8Array_ID = idof<Uint8Array>();
export const Int8Array_ID = idof<Int8Array>();

export function load_strategy_table(buffer: Uint8Array): void {
  if (buffer.length < 8) return;
  let view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let offset = 0;
  let num_nodes_64 = view.getUint64(offset, true); 
  offset += 8;
  for (let i: u64 = 0; i < num_nodes_64; i++) {
    if (offset + 9 > view.byteLength) break;
    let key = view.getUint64(offset, true);
    offset += 8;
    let n_act = view.getUint8(offset);
    offset += 1;
    let probs = new Uint8Array(n_act);
    for (let a: u8 = 0; a < n_act; a++) {
      probs[a] = view.getUint8(offset);
      offset += 1;
    }
    strategy_table.set(key, probs);
  }
}

function get_card_shift(card_id: i32): i32 {
    if (card_id == 0) return 0;
    if (card_id == 1) return 2;
    if (card_id == 2) return 4;
    if (card_id == 3) return 6;
    if (card_id == 4) return 8;
    if (card_id == 5) return 10;
    return 13;
}
function get_card_mask(card_id: i32): i32 {
    if (card_id <= 4) return 3;
    return 7;
}
function add_masks(a: u16, b: u16): u16 {
    let res: u16 = 0;
    for (let c = 0; c < 7; ++c) {
        let shift = <u16>get_card_shift(c);
        let m = get_card_mask(c);
        let count_a = (a >> shift) & m;
        let count_b = (b >> shift) & m;
        res |= <u16>(((count_a + count_b) & m) << shift);
    }
    return res;
}
function mask_to_flat(m: u16): i32[] {
    let res = new Array<i32>();
    for (let c = 0; c < 7; ++c) {
        let shift = <u16>get_card_shift(c);
        let count = (m >> shift) & get_card_mask(c);
        for (let i = 0; i < count; ++i) res.push(c);
    }
    return res;
}
function flat_to_mask(flat: i32[]): u16 {
    let m: u16 = 0;
    for (let i = 0; i < flat.length; ++i) m = add_masks(m, <u16>(1 << <u16>get_card_shift(flat[i])));
    return m;
}
function mask_to_string(m: u16): string {
    let flat = mask_to_flat(m);
    let s = "";
    for (let i = 0; i < flat.length; ++i) s += String.fromCharCode(65 + flat[i]);
    return s;
}
function parse_cards_to_mask(cards: string): u16 {
  let c0 = 0, c1 = 0, c2 = 0, c3 = 0, c4 = 0, c5 = 0, c6 = 0;
  for (let i = 0; i < cards.length; i++) {
    let code = cards.charCodeAt(i);
    if (code == 65) c0++; else if (code == 66) c1++; else if (code == 67) c2++;
    else if (code == 68) c3++; else if (code == 69) c4++; else if (code == 70) c5++;
    else if (code == 71) c6++;
  }
  let mask: u16 = 0;
  mask |= <u16>((c0 & 3) << 0); mask |= <u16>((c1 & 3) << 2); mask |= <u16>((c2 & 3) << 4);
  mask |= <u16>((c3 & 3) << 6); mask |= <u16>((c4 & 3) << 8); mask |= <u16>((c5 & 7) << 10); mask |= <u16>((c6 & 7) << 13);
  return mask;
}

class Action {
    type: u8; cards: u16; extra: u16;
    constructor(t: u8, c: u16, e: u16) { this.type = t; this.cards = c; this.extra = e; }
}

function get_legal_actions(used: u8, hand: u16, phase: u8, offered_group1: u16, offered_group2: u16): Action[] {
    let acts = new Array<Action>();
    let flat = mask_to_flat(hand);

    if (phase == 3) {
        let off = mask_to_flat(offered_group1);
        let uniq = new Array<i32>();
        for (let i = 0; i < off.length; i++) if (!uniq.includes(off[i])) uniq.push(off[i]);
        uniq.sort();
        for (let i = 0; i < uniq.length; i++) acts.push(new Action(5, <u16>(1 << <u16>get_card_shift(uniq[i])), 0));
        return acts;
    }
    if (phase == 4) {
        acts.push(new Action(6, offered_group1, offered_group2));
        acts.push(new Action(6, offered_group2, offered_group1));
        return acts;
    }
    if (!(used & 0x01) && flat.length >= 1) {
        let uniq = new Array<i32>();
        for (let i = 0; i < flat.length; i++) if (!uniq.includes(flat[i])) uniq.push(flat[i]);
        uniq.sort();
        for (let i = 0; i < uniq.length; i++) acts.push(new Action(1, <u16>(1 << <u16>get_card_shift(uniq[i])), 0));
    }
    if (!(used & 0x02) && flat.length >= 2) {
        let uniq_m = new Array<u16>();
        for (let i = 0; i < flat.length; ++i) {
            for (let j = i + 1; j < flat.length; ++j) {
                let m = add_masks(<u16>(1 << <u16>get_card_shift(flat[i])), <u16>(1 << <u16>get_card_shift(flat[j])));
                if (!uniq_m.includes(m)) uniq_m.push(m);
            }
        }
        uniq_m.sort();
        for (let i = 0; i < uniq_m.length; i++) acts.push(new Action(2, uniq_m[i], 0));
    }
    if (!(used & 0x04) && flat.length >= 3) acts.push(new Action(3, flat_to_mask([flat[0], flat[1], flat[2]]), 0));
    if (!(used & 0x08) && flat.length >= 4) {
        let g1 = flat_to_mask([flat[0], flat[1]]); let g2 = flat_to_mask([flat[2], flat[3]]);
        acts.push(new Action(4, g1, g2));
    }
    if (acts.length == 0) acts.push(new Action(1, 0, 0));
    return acts;
}

function parse_game_state(history: string): u64[] {
  let p1_a: u8 = 0, p2_a: u8 = 0;
  let depth: u64 = 0; let phase: u64 = 2;
  let og1: u16 = 0, og2: u16 = 0;
  let p_turn: u8 = 0;

  let tokens = history.split(" ");
  for (let i = 0; i < tokens.length; i++) {
    let token = tokens[i];
    if (token.length == 0) continue;
    let type_char = token.charCodeAt(0);
    
    if (type_char == 45) { // '-'
      phase = 2; p_turn = 1 - p_turn; depth++; continue;
    }

    let act_type: u8 = 0;
    if (type_char == 49) act_type = 1; else if (type_char == 50) act_type = 2; 
    else if (type_char == 51) act_type = 3; else if (type_char == 52) act_type = 4;

    if (act_type >= 1 && act_type <= 4) {
      if (p_turn == 0) p1_a |= <u8>(1 << (act_type - 1)); else p2_a |= <u8>(1 << (act_type - 1));
      depth++;
      let dash_idx = token.indexOf("-");
      if (dash_idx != -1) phase = 2;
      else if (act_type == 3 || act_type == 4) {
          phase = (act_type == 3) ? 3 : 4;
          let off_s = token.substring(1);
          if (act_type == 3) { og1 = parse_cards_to_mask(off_s); og2 = 0; }
          if (act_type == 4) {
             let halflen = off_s.length / 2;
             og1 = parse_cards_to_mask(off_s.substring(0, halflen));
             og2 = parse_cards_to_mask(off_s.substring(halflen));
          }
      }
      p_turn = 1 - p_turn;
    }
  }
  return [u64(p_turn), u64(p1_a), u64(p2_a), depth, phase, u64(og1), u64(og2)];
}

function get_info_set_key_u64(my_player: u64, p1_act: u8, p2_act: u8, depth: u64, phase: u64, og1: u16, og2: u16, my_hand: u16): u64 {
  let my_a = (my_player == 0) ? p1_act : p2_act;
  let op_a = (my_player == 0) ? p2_act : p1_act;
  let k1: u64 = depth;
  k1 |= (u64(my_a) << 8); k1 |= (u64(op_a) << 12); k1 |= (phase << 16);
  k1 |= (u64(og1) << 20); k1 |= (u64(og2) << 36);
  let k2: u64 = 0; k2 |= (u64(my_hand) << 16); // note played is 0 here to avoid desync
  let x = k1; let y = k2;
  x ^= x >> 33; x *= 0xff51afd7ed558ccd; x ^= x >> 33;
  y ^= y >> 33; y *= 0xc4ceb9fe1a85ec53; y ^= y >> 33;
  return x ^ y;
}

function action_to_string(act: Action): string {
    if (act.type == 5 || act.type == 6) return "-" + mask_to_string(act.cards);
    if (act.type == 1) return "1" + mask_to_string(act.cards);
    if (act.type == 2) return "2" + mask_to_string(act.cards);
    if (act.type == 3) return "3" + mask_to_string(act.cards);
    if (act.type == 4) return "4" + mask_to_string(act.cards) + mask_to_string(act.extra);
    return "";
}

function fallback_greedy_action(my_a: u8, phase: u64, og1: u16, og2: u16, cards: string): string {
  if (phase == 3) return "-" + mask_to_string(og1).charAt(0);
  if (phase == 4) return "-" + mask_to_string(og1);
  if (!(my_a & 1) && cards.length >= 1) return "1" + cards.substr(0, 1);
  if (!(my_a & 2) && cards.length >= 2) return "2" + cards.substr(0, 2);
  if (!(my_a & 4) && cards.length >= 3) return "3" + cards.substr(0, 3);
  if (!(my_a & 8) && cards.length >= 4) return "4" + cards.substr(0, 4);
  return "";
}

export function hanamikoji_action(history: string, cards: string, board: Int8Array): string {
  let gs = parse_game_state(history);
  let my_player = gs[0]; let p1_act = u8(gs[1]); let p2_act = u8(gs[2]);
  let depth = gs[3]; let phase = gs[4]; let og1 = u16(gs[5]); let og2 = u16(gs[6]);
  let my_hand = parse_cards_to_mask(cards);
  let key = get_info_set_key_u64(my_player, p1_act, p2_act, depth, phase, og1, og2, my_hand);

  if (strategy_table.has(key)) {
    let probs = strategy_table.get(key);
    let max_p: u8 = 0; let best_idx: i32 = 0;
    for (let i = 0; i < probs.length; i++) {
        if (probs[i] > max_p) { max_p = probs[i]; best_idx = i; }
    }
    let legal = get_legal_actions((my_player == 0) ? p1_act : p2_act, my_hand, u8(phase), og1, og2);
    if (best_idx < legal.length) return action_to_string(legal[best_idx]);
  }
  return fallback_greedy_action((my_player == 0) ? p1_act : p2_act, phase, og1, og2, cards);
}
