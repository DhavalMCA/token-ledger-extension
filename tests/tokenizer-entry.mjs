import { countTokens, setMergeCacheSize } from 'gpt-tokenizer/encoding/o200k_base';
setMergeCacheSize(0);
const opt = { disallowedSpecial: new Set() };
globalThis.countText = (value) => countTokens(value, opt);
