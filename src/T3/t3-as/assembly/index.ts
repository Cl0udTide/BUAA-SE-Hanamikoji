const SHIFTS: i32[] = [0, 2, 4, 6, 8, 10, 13];
const MASKS: i32[] = [3, 3, 3, 3, 3, 7, 7];
const SCORES: i32[] = [2, 2, 2, 3, 3, 4, 5];
const FULL_DECK: u16 = 0xDD55 as u16;
const MODE_STARTER: u8 = 0;
const MODE_RESPONDER: u8 = 1;

let seed: u32 = 1234567;

class ParsedState {
    usedMe: u8 = 0;
    usedOpp: u8 = 0;
    startedMe: bool = false;
    phase: u8 = 0;
    offer1: u16 = 0;
    offer2: u16 = 0;
    myRound: u16 = 0;
    oppRound: u16 = 0;
    myDiscard: u16 = 0;
    oppDiscard: u16 = 0;
    actionsOpp: i32 = 0;
    consumedOpp: i32 = 0;
}

class Action {
    type: u8;
    cards: u16;
    extra: u16;

    constructor(type: u8, cards: u16 = 0, extra: u16 = 0) {
        this.type = type;
        this.cards = cards;
        this.extra = extra;
    }
}

function get_card_shift(cardId: i32): i32 {
    return SHIFTS[cardId];
}

function get_card_mask(cardId: i32): i32 {
    return MASKS[cardId];
}

function char_to_card_id(code: i32): i32 {
    if (code < 65 || code > 71) return -1;
    return code - 65;
}

function add_masks(left: u16, right: u16): u16 {
    let result: u16 = 0;
    for (let cardId = 0; cardId < 7; cardId++) {
        const shift = get_card_shift(cardId);
        const mask = get_card_mask(cardId);
        const count = ((left >> <u16>shift) & <u16>mask) + ((right >> <u16>shift) & <u16>mask);
        result |= <u16>((count & mask) << shift);
    }
    return result;
}

function subtract_masks(left: u16, right: u16): u16 {
    let result: u16 = 0;
    for (let cardId = 0; cardId < 7; cardId++) {
        const shift = get_card_shift(cardId);
        const mask = get_card_mask(cardId);
        let count = ((left >> <u16>shift) & <u16>mask) - ((right >> <u16>shift) & <u16>mask);
        if (count < 0) count = 0;
        result |= <u16>((count & mask) << shift);
    }
    return result;
}

function mask_count(maskValue: u16, cardId: i32): i32 {
    return (maskValue >> <u16>get_card_shift(cardId)) & <u16>get_card_mask(cardId);
}

function one_card_mask(cardId: i32): u16 {
    return <u16>(1 << <u16>get_card_shift(cardId));
}

function parse_cards_to_mask(cards: string): u16 {
    let maskValue: u16 = 0;
    for (let index = 0; index < cards.length; index++) {
        const cardId = char_to_card_id(cards.charCodeAt(index));
        if (cardId >= 0) {
            maskValue = add_masks(maskValue, one_card_mask(cardId));
        }
    }
    return maskValue;
}

function mask_to_flat(maskValue: u16): Array<i32> {
    const result = new Array<i32>();
    for (let cardId = 0; cardId < 7; cardId++) {
        const count = mask_count(maskValue, cardId);
        for (let k = 0; k < count; k++) {
            result.push(cardId);
        }
    }
    return result;
}

function mask_to_string(maskValue: u16): string {
    let result = "";
    for (let cardId = 0; cardId < 7; cardId++) {
        const count = mask_count(maskValue, cardId);
        for (let k = 0; k < count; k++) {
            result += String.fromCharCode(65 + cardId);
        }
    }
    return result;
}

function make_used_bit(actionType: i32): u8 {
    return <u8>(1 << <u8>(actionType - 1));
}

function array_contains_i32(values: Array<i32>, target: i32): bool {
    for (let i = 0; i < values.length; i++) {
        if (values[i] == target) return true;
    }
    return false;
}

function array_contains_u32(values: Array<u32>, target: u32): bool {
    for (let i = 0; i < values.length; i++) {
        if (values[i] == target) return true;
    }
    return false;
}

function rand(): f32 {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return <f32>(seed % 10000) / 10000.0;
}

function mix_seed(history: string, cards: string): void {
    seed ^= <u32>history.length * 2654435761;
    seed ^= <u32>cards.charCodeAt(cards.length > 0 ? 0 : 0) * 1013904223;
    seed = ((seed ^ (seed >> 16)) * 0x45d9f3b) & 0x7fffffff;
    if (seed == 0) seed = 1;
}

function infer_started_me_from_action_count(actionCount: i32): bool {
    return (actionCount & 1) == 0;
}

function infer_round(board: Int8Array): i32 {
    let nonNeutral = 0;
    for (let i = 0; i < 7; i++) {
        if (board[i] != 0) nonNeutral++;
    }
    if (nonNeutral == 0) return 1;
    if (nonNeutral <= 5) return 2;
    return 3;
}

function judge_by_board(board: Int8Array, round: i32): i32 {
    let myScore = 0;
    let oppScore = 0;
    let myCount = 0;
    let oppCount = 0;
    for (let i = 0; i < 7; i++) {
        if (board[i] == 1) {
            myScore += SCORES[i];
            myCount++;
        } else if (board[i] == -1) {
            oppScore += SCORES[i];
            oppCount++;
        }
    }

    if (myScore >= 11) return 1;
    if (oppScore >= 11) return -1;
    if (myCount >= 4 && oppScore < 11) return 1;
    if (oppCount >= 4 && myScore < 11) return -1;
    if (round < 3) return 0;
    if (myScore != oppScore) return myScore > oppScore ? 1 : -1;

    const tier0Mine = board[6] == 1;
    const tier0Opp = board[6] == -1;
    if (tier0Mine != tier0Opp) return tier0Mine ? 1 : -1;
    const tier1Mine = board[5] == 1;
    const tier1Opp = board[5] == -1;
    if (tier1Mine != tier1Opp) return tier1Mine ? 1 : -1;
    const tier2Mine = board[3] == 1 || board[4] == 1;
    const tier2Opp = board[3] == -1 || board[4] == -1;
    if (tier2Mine != tier2Opp) return tier2Mine ? 1 : -1;
    const tier3Mine = board[0] == 1 || board[1] == 1 || board[2] == 1;
    const tier3Opp = board[0] == -1 || board[1] == -1 || board[2] == -1;
    if (tier3Mine != tier3Opp) return tier3Mine ? 1 : -1;
    return 2;
}

function parse_history(history: string): ParsedState {
    const state = new ParsedState();
    const tokens = history.split(" ");
    const compact = new Array<string>();
    for (let i = 0; i < tokens.length; i++) {
        const token = tokens[i].trim();
        if (token.length > 0) compact.push(token);
    }

    const count = compact.length;
    const startIsMe = infer_started_me_from_action_count(count);
    state.startedMe = startIsMe;

    for (let index = 0; index < count; index++) {
        const token = compact[index];
        if (token.length < 2) continue;
        const actionType = token.charCodeAt(0) - 48;
        if (actionType < 1 || actionType > 4) continue;

        const actorIsMe = ((index & 1) == 0) == startIsMe;
        if (actorIsMe) {
            state.usedMe |= make_used_bit(actionType);
        } else {
            state.usedOpp |= make_used_bit(actionType);
            state.actionsOpp += 1;
            state.consumedOpp += actionType;
        }

        const dashIndex = token.indexOf("-");
        if (dashIndex < 0 && index == count - 1 && (actionType == 3 || actionType == 4)) {
            state.phase = <u8>actionType;
            if (actionType == 3) {
                state.offer1 = parse_cards_to_mask(token.substring(1));
            } else {
                state.offer1 = parse_cards_to_mask(token.substring(1, 3));
                state.offer2 = parse_cards_to_mask(token.substring(3));
            }
            continue;
        }

        if (actionType == 1) {
            const visible = token.substring(1, dashIndex >= 0 ? dashIndex : token.length);
            if (actorIsMe) state.myRound = add_masks(state.myRound, parse_cards_to_mask(visible));
            else state.oppRound = add_masks(state.oppRound, parse_cards_to_mask(visible));
            continue;
        }

        if (actionType == 2) {
            const discarded = token.substring(1, dashIndex >= 0 ? dashIndex : token.length);
            if (actorIsMe) state.myDiscard = add_masks(state.myDiscard, parse_cards_to_mask(discarded));
            else state.oppDiscard = add_masks(state.oppDiscard, parse_cards_to_mask(discarded));
            continue;
        }

        if (actionType == 3 && dashIndex >= 0) {
            const offered = parse_cards_to_mask(token.substring(1, dashIndex));
            const chosen = parse_cards_to_mask(token.substring(dashIndex + 1));
            const rest = subtract_masks(offered, chosen);
            if (actorIsMe) {
                state.myRound = add_masks(state.myRound, rest);
                state.oppRound = add_masks(state.oppRound, chosen);
            } else {
                state.myRound = add_masks(state.myRound, chosen);
                state.oppRound = add_masks(state.oppRound, rest);
            }
            continue;
        }

        if (actionType == 4 && dashIndex >= 0) {
            const left = parse_cards_to_mask(token.substring(1, 3));
            const right = parse_cards_to_mask(token.substring(3, dashIndex));
            const chosen = parse_cards_to_mask(token.substring(dashIndex + 1));
            const mine = chosen == left ? left : right;
            const other = chosen == left ? right : left;
            if (actorIsMe) {
                state.myRound = add_masks(state.myRound, other);
                state.oppRound = add_masks(state.oppRound, mine);
            } else {
                state.myRound = add_masks(state.myRound, mine);
                state.oppRound = add_masks(state.oppRound, other);
            }
        }
    }

    return state;
}

function unique_single_actions(offer: u16): Array<Action> {
    const actions = new Array<Action>();
    const seen = new Array<i32>();
    for (let cardId = 0; cardId < 7; cardId++) {
        if (mask_count(offer, cardId) <= 0) continue;
        if (array_contains_i32(seen, cardId)) continue;
        seen.push(cardId);
        actions.push(new Action(5, one_card_mask(cardId), 0));
    }
    return actions;
}

function highest_cards_from_pool(pool: u16, need: i32): u16 {
    let result: u16 = 0;
    let remaining = need;
    for (let cardId = 6; cardId >= 0 && remaining > 0; cardId--) {
        let count = mask_count(pool, cardId);
        while (count > 0 && remaining > 0) {
            result = add_masks(result, one_card_mask(cardId));
            count--;
            remaining--;
        }
    }
    return result;
}

function build_unknown_pool(state: ParsedState, myHand: u16, myRound: u16, oppRound: u16): u16 {
    let pool = subtract_masks(FULL_DECK, myHand);
    pool = subtract_masks(pool, myRound);
    pool = subtract_masks(pool, oppRound);
    pool = subtract_masks(pool, state.myDiscard);
    pool = subtract_masks(pool, state.oppDiscard);
    if (state.phase == 3) {
        pool = subtract_masks(pool, state.offer1);
    } else if (state.phase == 4) {
        pool = subtract_masks(pool, add_masks(state.offer1, state.offer2));
    }

    return pool;
}

function estimate_hand_size(state: ParsedState, pool: u16): i32 {
    let handSize = 6 + state.actionsOpp - state.consumedOpp + 1;
    if (handSize < 0) handSize = 0;
    const available = mask_to_flat(pool).length;
    if (handSize > available) handSize = available;
    return handSize;
}

function sample_opponent_hand(pool: u16, handSize: i32): u16 {
    const flat = mask_to_flat(pool);
    let result: u16 = 0;
    for (let i = 0; i < handSize && flat.length > 0; i++) {
        const index = <i32>(rand() * <f32>flat.length);
        const cardId = flat[index];
        result = add_masks(result, one_card_mask(cardId));
        flat.splice(index, 1);
    }
    return result;
}

function estimate_opponent_next_hand(state: ParsedState, myHand: u16, myRound: u16, oppRound: u16, sampled: bool): u16 {
    const pool = build_unknown_pool(state, myHand, myRound, oppRound);
    const handSize = estimate_hand_size(state, pool);
    return sampled ? sample_opponent_hand(pool, handSize) : highest_cards_from_pool(pool, handSize);
}

function strongest_opening_hand(myHand: u16, myRound: u16, oppRound: u16): u16 {
    let pool = subtract_masks(FULL_DECK, myHand);
    pool = subtract_masks(pool, myRound);
    pool = subtract_masks(pool, oppRound);
    let handSize = 7;
    const available = mask_to_flat(pool).length;
    if (handSize > available) handSize = available;
    return highest_cards_from_pool(pool, handSize);
}

function get_legal_actions(used: u8, hand: u16, phase: u8, offer1: u16, offer2: u16): Array<Action> {
    if (phase == 3) return unique_single_actions(offer1);

    if (phase == 4) {
        const actions = new Array<Action>();
        actions.push(new Action(6, offer1, 0));
        if (offer2 != offer1) actions.push(new Action(6, offer2, 0));
        return actions;
    }

    const actions = new Array<Action>();
    const flat = mask_to_flat(hand);
    const count = flat.length;

    if ((used & 1) == 0 && count >= 1) {
        const seen = new Array<i32>();
        for (let i = 0; i < count; i++) {
            const cardId = flat[i];
            if (array_contains_i32(seen, cardId)) continue;
            seen.push(cardId);
            actions.push(new Action(1, one_card_mask(cardId), 0));
        }
    }

    if ((used & 2) == 0 && count >= 2) {
        const seen = new Array<u32>();
        for (let i = 0; i < count; i++) {
            for (let j = i + 1; j < count; j++) {
                const maskValue = add_masks(one_card_mask(flat[i]), one_card_mask(flat[j]));
                const key = <u32>maskValue;
                if (array_contains_u32(seen, key)) continue;
                seen.push(key);
                actions.push(new Action(2, maskValue, 0));
            }
        }
    }

    if ((used & 4) == 0 && count >= 3) {
        const seen = new Array<u32>();
        for (let i = 0; i < count; i++) {
            for (let j = i + 1; j < count; j++) {
                for (let k = j + 1; k < count; k++) {
                    const maskValue = add_masks(add_masks(one_card_mask(flat[i]), one_card_mask(flat[j])), one_card_mask(flat[k]));
                    const key = <u32>maskValue;
                    if (array_contains_u32(seen, key)) continue;
                    seen.push(key);
                    actions.push(new Action(3, maskValue, 0));
                }
            }
        }
    }

    if ((used & 8) == 0 && count >= 4) {
        const seen = new Array<u32>();
        for (let i = 0; i < count; i++) {
            for (let j = i + 1; j < count; j++) {
                for (let k = j + 1; k < count; k++) {
                    for (let l = k + 1; l < count; l++) {
                        const picked = [flat[i], flat[j], flat[k], flat[l]];
                        for (let variant = 0; variant < 3; variant++) {
                            let a = 0, b = 1, c = 2, d = 3;
                            if (variant == 1) {
                                a = 0; b = 2; c = 1; d = 3;
                            } else if (variant == 2) {
                                a = 0; b = 3; c = 1; d = 2;
                            }

                            let left = add_masks(one_card_mask(picked[a]), one_card_mask(picked[b]));
                            let right = add_masks(one_card_mask(picked[c]), one_card_mask(picked[d]));
                            if (right < left) {
                                const tmp = left;
                                left = right;
                                right = tmp;
                            }
                            const key = <u32>left | (<u32>right << 16);
                            if (array_contains_u32(seen, key)) continue;
                            seen.push(key);
                            actions.push(new Action(4, left, right));
                        }
                    }
                }
            }
        }
    }

    return actions;
}

function evaluate_round_board(mode: u8, myRound: u16, oppRound: u16, board: Int8Array, round: i32): f32 {
    const nextBoard = new Int8Array(7);
    let pressure = 0.0 as f32;
    const swingWeight: f32 = mode == MODE_STARTER ? 0.8 : 1.2;
    const controlWeight: f32 = mode == MODE_STARTER ? 3.5 : 4.0;
    for (let cardId = 0; cardId < 7; cardId++) {
        const myCount = mask_count(myRound, cardId);
        const oppCount = mask_count(oppRound, cardId);
        let control = board[cardId];
        if (myCount > oppCount) control = 1;
        else if (myCount < oppCount) control = -1;
        nextBoard[cardId] = control;

        const swing = myCount - oppCount;
        pressure += <f32>swing * <f32>SCORES[cardId] * swingWeight;
        if (control == 1) pressure += <f32>SCORES[cardId] * controlWeight;
        else if (control == -1) pressure -= <f32>SCORES[cardId] * controlWeight;

        if (mode == MODE_RESPONDER) {
            if (myCount >= 2 && oppCount == 0 && SCORES[cardId] >= 3) {
                pressure += 6.0;
            }
            if (oppCount >= 2 && myCount == 0 && SCORES[cardId] >= 3) {
                pressure -= 6.0;
            }
        }
    }

    const judged = judge_by_board(nextBoard, round);
    if (judged == 1) return 10000.0;
    if (judged == -1) return -10000.0;
    if (judged == 2) return 0.0;
    return pressure;
}

function evaluate_opponent_action(mode: u8, action: Action, myRound: u16, oppRound: u16, board: Int8Array, round: i32): f32 {
    if (action.type == 1) {
        return evaluate_round_board(mode, myRound, add_masks(oppRound, action.cards), board, round);
    }

    if (action.type == 2) {
        let score = evaluate_round_board(mode, myRound, oppRound, board, round);
        const flat = mask_to_flat(action.cards);
        for (let i = 0; i < flat.length; i++) {
            score += <f32>SCORES[flat[i]] * 1.1;
        }
        return score;
    }

    if (action.type == 3) {
        const responses = unique_single_actions(action.cards);
        let best = -1e9 as f32;
        for (let i = 0; i < responses.length; i++) {
            const chosen = responses[i].cards;
            const candidateMy = add_masks(myRound, chosen);
            const candidateOpp = add_masks(oppRound, subtract_masks(action.cards, chosen));
            const score = evaluate_round_board(mode, candidateMy, candidateOpp, board, round);
            if (score > best) best = score;
        }
        return best;
    }

    if (action.type == 4) {
        const takeLeft = evaluate_round_board(mode, add_masks(myRound, action.cards), add_masks(oppRound, action.extra), board, round);
        const takeRight = evaluate_round_board(mode, add_masks(myRound, action.extra), add_masks(oppRound, action.cards), board, round);
        return takeLeft > takeRight ? takeLeft : takeRight;
    }

    return evaluate_round_board(mode, myRound, oppRound, board, round);
}

function opponent_lookahead_score(mode: u8, state: ParsedState, myHand: u16, myRound: u16, oppRound: u16, board: Int8Array, round: i32): f32 {
    if (mode == MODE_STARTER) {
        const oppHand = estimate_opponent_next_hand(state, myHand, myRound, oppRound, false);
        const oppLegal = get_legal_actions(state.usedOpp, oppHand, 0, 0, 0);
        if (oppLegal.length == 0) {
            return evaluate_round_board(mode, myRound, oppRound, board, round);
        }

        let worst = evaluate_opponent_action(mode, oppLegal[0], myRound, oppRound, board, round);
        for (let i = 1; i < oppLegal.length; i++) {
            const score = evaluate_opponent_action(mode, oppLegal[i], myRound, oppRound, board, round);
            if (score < worst) worst = score;
        }
        return worst;
    }

    const hasOppInfo = state.actionsOpp > 0;
    const samples = hasOppInfo ? 10 : 1;
    let total = 0.0 as f32;

    for (let s = 0; s < samples; s++) {
        const oppHand = hasOppInfo
            ? estimate_opponent_next_hand(state, myHand, myRound, oppRound, true)
            : strongest_opening_hand(myHand, myRound, oppRound);
        const oppLegal = get_legal_actions(state.usedOpp, oppHand, 0, 0, 0);
        if (oppLegal.length == 0) {
            total += evaluate_round_board(mode, myRound, oppRound, board, round);
            continue;
        }

        let worst = evaluate_opponent_action(mode, oppLegal[0], myRound, oppRound, board, round);
        for (let i = 1; i < oppLegal.length; i++) {
            const score = evaluate_opponent_action(mode, oppLegal[i], myRound, oppRound, board, round);
            if (score < worst) worst = score;
        }
        total += worst;
    }

    return total / <f32>samples;
}

function evaluate_pending_action(mode: u8, action: Action, state: ParsedState, board: Int8Array, round: i32): f32 {
    let myRound = state.myRound;
    let oppRound = state.oppRound;

    if (state.phase == 3 && action.type == 5) {
        myRound = add_masks(myRound, action.cards);
        oppRound = add_masks(oppRound, subtract_masks(state.offer1, action.cards));
        return evaluate_round_board(mode, myRound, oppRound, board, round);
    }

    if (state.phase == 4 && action.type == 6) {
        const other = action.cards == state.offer1 ? state.offer2 : state.offer1;
        myRound = add_masks(myRound, action.cards);
        oppRound = add_masks(oppRound, other);
        return evaluate_round_board(mode, myRound, oppRound, board, round);
    }

    return -1e9 as f32;
}

function evaluate_action(mode: u8, action: Action, state: ParsedState, hand: u16, board: Int8Array, round: i32): f32 {
    if (state.phase != 0) {
        return evaluate_pending_action(mode, action, state, board, round);
    }

    let myRound = state.myRound;
    let oppRound = state.oppRound;
    const myHandAfter = subtract_masks(hand, action.type <= 4 ? add_masks(action.cards, action.extra) : action.cards);

    if (action.type == 1) {
        myRound = add_masks(myRound, action.cards);
        return opponent_lookahead_score(mode, state, myHandAfter, myRound, oppRound, board, round);
    }

    if (action.type == 2) {
        let score = opponent_lookahead_score(mode, state, myHandAfter, myRound, oppRound, board, round);
        const flat = mask_to_flat(action.cards);
        for (let i = 0; i < flat.length; i++) {
            score -= <f32>SCORES[flat[i]] * 1.1;
        }
        return score;
    }

    if (action.type == 3) {
        const responses = unique_single_actions(action.cards);
        let worst = 1e9 as f32;
        for (let i = 0; i < responses.length; i++) {
            const chosen = responses[i].cards;
            const candidateMy = add_masks(myRound, subtract_masks(action.cards, chosen));
            const candidateOpp = add_masks(oppRound, chosen);
            const score = evaluate_round_board(mode, candidateMy, candidateOpp, board, round);
            if (score < worst) worst = score;
        }
        return worst;
    }

    if (action.type == 4) {
        const giveLeft = evaluate_round_board(mode, add_masks(myRound, action.extra), add_masks(oppRound, action.cards), board, round);
        const giveRight = evaluate_round_board(mode, add_masks(myRound, action.cards), add_masks(oppRound, action.extra), board, round);
        return giveLeft < giveRight ? giveLeft : giveRight;
    }

    return -1e9 as f32;
}

function choose_action(mode: u8, legal: Array<Action>, state: ParsedState, hand: u16, board: Int8Array, round: i32): Action {
    let bestIndex = 0;
    let bestScore = evaluate_action(mode, legal[0], state, hand, board, round);
    for (let i = 1; i < legal.length; i++) {
        const score = evaluate_action(mode, legal[i], state, hand, board, round);
        if (score > bestScore) {
            bestScore = score;
            bestIndex = i;
        }
    }
    return legal[bestIndex];
}

function action_to_string(action: Action): string {
    if (action.type == 5 || action.type == 6) {
        return "-" + mask_to_string(action.cards);
    }
    if (action.type == 1) return "1" + mask_to_string(action.cards);
    if (action.type == 2) return "2" + mask_to_string(action.cards);
    if (action.type == 3) return "3" + mask_to_string(action.cards);
    if (action.type == 4) return "4" + mask_to_string(action.cards) + mask_to_string(action.extra);
    return "1A";
}

function fallback_action(cards: string, used: u8): string {
    const hand = parse_cards_to_mask(cards);
    const legal = get_legal_actions(used, hand, 0, 0, 0);
    if (legal.length > 0) return action_to_string(legal[0]);
    if (cards.length > 0) return "1" + cards.substring(0, 1);
    return "1A";
}

export function hanamikoji_action(history: string, cards: string, board: Int8Array): string {
    mix_seed(history, cards);
    const state = parse_history(history);
    const hand = parse_cards_to_mask(cards);
    const legal = get_legal_actions(state.usedMe, hand, state.phase, state.offer1, state.offer2);
    if (legal.length == 0) return fallback_action(cards, state.usedMe);

    const round = infer_round(board);
    const mode = state.startedMe ? MODE_STARTER : MODE_RESPONDER;
    const chosen = choose_action(mode, legal, state, hand, board, round);
    return action_to_string(chosen);
}
