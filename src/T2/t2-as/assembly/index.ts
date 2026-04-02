export function calc_current_state(history: string, board: Int8Array): Int8Array {
  let my_cards = new Int8Array(7);
  let opp_cards = new Int8Array(7);
  let new_board = new Int8Array(7);

  // 初始化 current board
  for (let i = 0; i < 7; i++) {
    new_board[i] = board[i];
  }

  let segments = history.split(" ");
  let valid_idx = 0;

  for (let i = 0; i < segments.length; i++) {
    let p = segments[i].trim();
    if (p.length == 0) continue;

    let is_me = (valid_idx % 2 == 0);
    valid_idx++;

    let action_type = p.charAt(0);
    // '2' 为取舍，丢弃这两张牌，双方都不获得
    if (action_type == '2') {
      continue;
    }

    let dash_idx = p.indexOf("-");
    let offered_str = p.substring(1, dash_idx != -1 ? dash_idx : p.length);
    let chosen_str = dash_idx != -1 ? p.substring(dash_idx + 1) : "";

    let offer_counts = new Int8Array(7);
    for (let j = 0; j < offered_str.length; j++) {
      let charCode = offered_str.charCodeAt(j);
      if (charCode >= 65 && charCode <= 71) { // 'A'-'G'
        offer_counts[charCode - 65]++;
      }
    }

    let chosen_counts = new Int8Array(7);
    for (let j = 0; j < chosen_str.length; j++) {
      let charCode = chosen_str.charCodeAt(j);
      if (charCode >= 65 && charCode <= 71) {
        chosen_counts[charCode - 65]++;
      }
    }

    // 更新双方获得的牌
    for (let idx = 0; idx < 7; idx++) {
      let remain = offer_counts[idx] - chosen_counts[idx];
      if (is_me) {
        my_cards[idx] += remain;
        opp_cards[idx] += chosen_counts[idx];
      } else {
        opp_cards[idx] += remain;
        my_cards[idx] += chosen_counts[idx];
      }
    }
  }

  // 结算并更新倾心标记位置
  for (let i = 0; i < 7; i++) {
    if (my_cards[i] > opp_cards[i]) {
      new_board[i] = 1;
    } else if (my_cards[i] < opp_cards[i]) {
      new_board[i] = -1;
    }
  }

  // 计算输出的二维数组打平: 长度为21的 Int8Array 
  // 依次为：my_cards(7), opp_cards(7), new_board(7)
  let flat = new Int8Array(21);
  for (let i = 0; i < 7; i++) {
    flat[i] = my_cards[i];
    flat[i + 7] = opp_cards[i];
    flat[i + 14] = new_board[i];
  }

  return flat;
}
