// Browser stand-in for the part of node:crypto that src/ uses. FOR THE DEMO ONLY: the hashing here is not secure,
// which is fine because the demo holds fictional data in the visitor's own tab. The server uses real Node crypto.
const hex = (s) => ({ hex: s, toString: () => s });
const random = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');
const mix = (s) => { let a = 5381, b = 52711; for (let i = 0; i < s.length; i++) { a = (a * 33) ^ s.charCodeAt(i); b = (b * 31) ^ s.charCodeAt(i); } return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0'); };
globalThis.Buffer ??= { from: hex };
export const randomBytes = (n) => hex(random(n));
export const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min));
export const scryptSync = (s, salt) => hex(mix(salt + s));
export const timingSafeEqual = (a, b) => a.hex === b.hex;
export const createHash = () => ({ update: (s) => ({ digest: () => mix(s) }) });
