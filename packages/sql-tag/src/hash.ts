/* eslint-disable no-bitwise, unicorn/prefer-code-point */

const toHex = (n: number): string => (n >>> 0).toString(16).padStart(8, "0");

/**
 * Synchronous 64 bits hash (cyrb53 without the final truncation) of the UTF-16
 * code units, as 16 hex digits: the same in every runtime. Not cryptographic.
 */
export const hashText = (text: string): string => {
  let h1 = 0xde_ad_be_ef;
  let h2 = 0x41_c6_ce_57;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2_654_435_761);
    h2 = Math.imul(h2 ^ code, 1_597_334_677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2_246_822_507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3_266_489_909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2_246_822_507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3_266_489_909);
  return toHex(h2) + toHex(h1);
};
