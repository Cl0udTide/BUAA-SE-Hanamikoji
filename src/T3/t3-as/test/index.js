import fs from "fs";
import { fileURLToPath } from "url";
import path from "path";

// 获取 __dirname 的 ESM 兼容写法
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// 动态通过 fs 加载 wasm，并将 strategy_real.bin 加载进 AS
import { instantiate } from "@assemblyscript/loader";

async function main() {
  const wasmBuffer = fs.readFileSync(path.join(__dirname, "../build/release.wasm"));

  const wasmModule = await instantiate(wasmBuffer, {
    env: {
      abort: () => { console.error("WASM Aborted"); }
    }
  });

  const exports = wasmModule.exports;

  // 1. 读取 C++ 导出的 strategy_real.bin
  const strategyBuffer = fs.readFileSync(path.join(__dirname, "../../t3-cpp-solver/strategy_real.bin"));

  // 2. 使用 loader 将 Node.js 的 buffer 分配进 AS 内存中
  let wasmStrategyArrayPtr = exports.__newArray(exports.Uint8Array_ID, strategyBuffer);

  // 3. 调用 AS 内部的字典初始化哈希表函数
  exports.load_strategy_table(wasmStrategyArrayPtr);
  console.log("[JS -> WASM] CFR strategy dictionary loaded successfully!");

  // 4. 调用模拟测试: 传入各种历史记录和手牌
  // string 参数需要通过 loader 的 __newString 函数分配给 Wasm
  let pHistory = exports.__newString("1E");
  let pCards = exports.__newString("AABCDG");

  // 长度为7的 board (Int8Array) 参数分配
  let boardArray = new Int8Array([1, 0, -1, 0, 0, 0, 0]);
  let pBoard = exports.__newArray(exports.Int8Array_ID, boardArray);

  // 5. 进行决策核心函数查表调用
  let resultPtr = exports.hanamikoji_action(pHistory, pCards, pBoard);
  let actionResult = exports.__getString(resultPtr);

  console.log("Decision from WASM Agent: ", actionResult);
}

main();
