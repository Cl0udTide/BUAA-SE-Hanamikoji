/**
 * 用「t3-as monte」策略自己和自己打一局（验证能否完整跑通对局引擎）。
 *
 * 前置：在 ../T3/t3-as monte 目录执行 npm install && npm run asbuild
 * 运行（在 T3 目录）：npm run self-play-monte
 */

import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { existsSync } from "node:fs";
import { formatWinnerLabel, runSingleMatch, winnerReasonText } from "./hanamikoji-engine.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const wasmGlue = join(__dirname, "t3-as monte", "build", "release.js");

if (!existsSync(wasmGlue)) {
  console.error(
    "找不到胶水文件：\n  %s\n请先在「t3-as monte」目录执行：npm install && npm run asbuild",
    wasmGlue
  );
  process.exit(1);
}

const url = pathToFileURL(wasmGlue).href;
const mod = await import(url);
const action = mod.hanamikoji_action ?? mod.HanamikojiAction ?? mod.hanamikojiAction;
if (typeof action !== "function") {
  console.error("模块未导出 hanamikoji_action：", Object.keys(mod));
  process.exit(1);
}

const maxMs = Number(process.env.HM_MAX_DECISION_MS || 2000);

const players = [
  { name: "Monte-甲", action, exportName: "hanamikoji_action", modulePath: wasmGlue },
  { name: "Monte-乙", action, exportName: "hanamikoji_action", modulePath: wasmGlue }
];

console.log("Monte 自对弈（双方同一 WASM 策略）…");
console.log("决策时限: %d ms\n", maxMs);

const result = runSingleMatch(players, maxMs);
const winner = result.winnerCode;

console.log("\n=== 自对弈结果 ===");
console.log(`胜者: ${formatWinnerLabel(players, winner)}（${winnerReasonText(result.reason)}）`);
console.log(`${players[0].name} 决策累计耗时: ${result.timeSpent[0].toFixed(3)} ms`);
console.log(`${players[1].name} 决策累计耗时: ${result.timeSpent[1].toFixed(3)} ms`);

if (typeof winner === "undefined" || result.reason?.endBy === "invalid") {
  console.error("对局异常结束，请检查策略返回是否与引擎规则一致。");
  process.exit(1);
}

console.log("\n策略与引擎对接正常（至少完成一局）。");
process.exit(0);
