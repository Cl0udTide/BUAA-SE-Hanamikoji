// 使用 AS 内置的 Map 作为哈希表
const strategy_table = new Map<u64, Uint8Array>();

// 导出系统类型标识供 JS Loader 使用
export const Uint8Array_ID = idof<Uint8Array>();
export const Int8Array_ID = idof<Int8Array>();

/**
 * 供 JS 环境初始化时调用：将 node 读取的 file buffer 传递进 wasm
 * @param buffer 从 JS 传进来的策略二进制字节流
 */
export function load_strategy_table(buffer: Uint8Array): void {
  if (buffer.length < 8) return;

  let view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  let offset = 0;

  // 获取总节点数
  let num_nodes = view.getUint64(offset, true); // true for little-endian
  offset += 8;

  for (let i: u64 = 0; i < num_nodes; i++) {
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

/**
 * 贪心兜底逻辑 (Greedy Fallback)
 * 如果在哈希表中查不到（由于深度截断或动作极其罕见），交给贪心处理
 */
function fallback_greedy_action(history: string, cards: string, board: Int8Array): string {
  let p1_actions: u8 = 0;
  let p2_actions: u8 = 0;
  let phase: u8 = 1;
  let p_turn: u8 = 0;
  let offered_str: string = "";

  let tokens = history.split(" ");
  for (let i = 0; i < tokens.length; i++) {
    let token = tokens[i];
    if (token.length == 0) continue;

    let act_type: u8 = 0;
    let type_char = token.charCodeAt(0);
    if (type_char == 49) act_type = 1;
    else if (type_char == 50) act_type = 2;
    else if (type_char == 51) act_type = 3;
    else if (type_char == 52) act_type = 4;

    if (act_type >= 1 && act_type <= 4) {
      if (p_turn == 0) p1_actions |= <u8>(1 << (act_type - 1));
      else p2_actions |= <u8>(1 << (act_type - 1));

      let dash_idx = token.indexOf("-");
      if (dash_idx != -1) {
        phase = 1;
      } else if (act_type == 3 || act_type == 4) {
        phase = (act_type == 3) ? 2 : 3;
        offered_str = token.substring(1);
      }
    }
    p_turn = 1 - p_turn;
  }

  let my_actions = (p_turn == 0) ? p1_actions : p2_actions;

  // 响应阶段
  if (phase == 2) {
    return "-" + offered_str.charAt(0); // 响应赠予：随便选1张
  }
  if (phase == 3) {
    let len = offered_str.length / 2;
    return "-" + offered_str.substring(0, len); // 响应竞争：随便选1组
  }

  // 正常主动回合阶段：找到一个没有用过的动作
  if (!(my_actions & 1) && cards.length >= 1) {
    return "1" + cards.substr(0, 1);
  }
  if (!(my_actions & 2) && cards.length >= 2) {
    return "2" + cards.substr(0, 2);
  }
  if (!(my_actions & 4) && cards.length >= 3) {
    return "3" + cards.substr(0, 3);
  }
  if (!(my_actions & 8) && cards.length >= 4) {
    return "4" + cards.substr(0, 4);
  }

  // 没有可用动作了或者牌不够了的保底兜底（一般规则下不会出现）
  return "";
}

/**
 * 将手中的卡牌字符串转换成 16-bit 对应的卡牌计数抽象 Mask
 */
function parse_cards_to_mask(cards: string): u16 {
  let c0 = 0, c1 = 0, c2 = 0, c3 = 0, c4 = 0, c5 = 0, c6 = 0;
  for (let i = 0; i < cards.length; i++) {
    let code = cards.charCodeAt(i);
    if (code == 65) c0++;      // A
    else if (code == 66) c1++; // B
    else if (code == 67) c2++; // C
    else if (code == 68) c3++; // D
    else if (code == 69) c4++; // E
    else if (code == 70) c5++; // F
    else if (code == 71) c6++; // G
  }
  let mask: u16 = 0;
  mask |= <u16>((c0 & 3) << 0);
  mask |= <u16>((c1 & 3) << 2);
  mask |= <u16>((c2 & 3) << 4);
  mask |= <u16>((c3 & 3) << 6);
  mask |= <u16>((c4 & 3) << 8);
  mask |= <u16>((c5 & 7) << 10);
  mask |= <u16>((c6 & 7) << 13);
  return mask;
}

/**
 * 解析状态，生成与 C++ 端完全一致的同构 InfoSet Key 
 */
function get_info_set_key(history: string, cards: string): u64 {
  let p1_actions: u8 = 0;
  let p2_actions: u8 = 0;
  let depth: u64 = 0;
  let phase: u64 = 1; // 1=PHASE_ACTION
  let offered_cards: u16 = 0;
  let p_turn: u8 = 0;

  let tokens = history.split(" ");
  for (let i = 0; i < tokens.length; i++) {
    let token = tokens[i];
    if (token.length == 0) continue;

    let act_type: u8 = 0;
    let type_char = token.charCodeAt(0);
    if (type_char == 49) act_type = 1; // '1'
    else if (type_char == 50) act_type = 2; // '2'
    else if (type_char == 51) act_type = 3; // '3'
    else if (type_char == 52) act_type = 4; // '4'

    if (p_turn == 0) p1_actions |= <u8>(1 << (act_type - 1));
    else p2_actions |= <u8>(1 << (act_type - 1));

    depth++;

    if (act_type == 3 || act_type == 4) {
      let dash_idx = token.indexOf("-");
      if (dash_idx != -1) {
        depth++; // 有响应则深度+1
        phase = 1; // 返回到常规阶段
      } else {
        // 未响应，说明进入等待响应阶段
        phase = (act_type == 3) ? 2 : 3;
        let offered_str = token.substring(1);
        offered_cards = parse_cards_to_mask(offered_str);
      }
    }
    p_turn = 1 - p_turn; // 交替行动权
  }

  // 确定查询者的视角
  let my_player = p_turn;
  let my_actions = (my_player == 0) ? p1_actions : p2_actions;
  let opp_actions = (my_player == 0) ? p2_actions : p1_actions;

  let my_hand = parse_cards_to_mask(cards);

  // 根据 cfr_solver.cpp 中的位图逻辑合并 Key
  let key: u64 = depth;
  key |= (u64(my_actions) << 8);
  key |= (u64(opp_actions) << 12);
  key |= (u64(phase) << 16);
  key |= (u64(offered_cards) << 20);
  key |= (u64(my_hand) << 36);

  return key;
}

/**
 * 核心决策接口: 传入回合状态返回决策 Action
 * @param history 空格分割的对局记录 "1E 3FGG-G" 等
 * @param cards 己方手牌
 * @param board 长度为7的得分板情况
 */
export function hanamikoji_action(history: string, cards: string, board: Int8Array): string {
  let key = get_info_set_key(history, cards);

  if (strategy_table.has(key)) {
    let probs = strategy_table.get(key);

    let max_p: u8 = 0;
    let best_idx: i32 = 0;
    for (let i = 0; i < probs.length; i++) {
      if (probs[i] > max_p) {
        max_p = probs[i];
        best_idx = i;
      }
    }

    // 把 best_idx 翻译回行动字符串。此映射与 C++ 侧挂钩
    // return action_to_string(best_idx);
    return "4ABCD-AB";
  }

  return fallback_greedy_action(history, cards, board);
}
