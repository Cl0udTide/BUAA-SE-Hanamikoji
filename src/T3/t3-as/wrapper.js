import { hanamikoji_action, load_strategy_table } from './build/release.js';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// 读取上一级编译出的 bin 字典并喂给 WASM
const binPath = join(__dirname, '../t3-cpp-solver/strategy_real.bin');
try {
    const binBuffer = readFileSync(binPath);
    // release.js 中会自动帮我们将 JS UintArray 转换并送进 WASM Memory
    load_strategy_table(new Uint8Array(binBuffer));
    console.log("✅ [AS Bot] Strategy bin loaded perfectly.");
} catch (e) {
    console.log("❌ [AS Bot] Failed to load strategy_real.bin, fallback applied.", e.message);
}

// 暴露出满足要求名称的核心函数
export { hanamikoji_action };
