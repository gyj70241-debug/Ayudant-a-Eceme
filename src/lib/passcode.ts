const PBKDF2_ITERATIONS = 100000;
const SALT_BYTES = 16;
const HASH_BITS = 256;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function derivePbkdf2Hex(plainText: string, salt: Uint8Array): Promise<string> {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error(
      'LA VERIFICACIÓN DE CLAVE REQUIERE UNA CONEXIÓN SEGURA (HTTPS). ABRE LA APLICACIÓN DESDE EL ENLACE HTTPS.',
    );
  }

  const encoder = new TextEncoder();
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(plainText),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );

  const saltBuffer = new Uint8Array(salt).buffer;
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    HASH_BITS,
  );

  return bytesToHex(new Uint8Array(derivedBits));
}

export async function hashPasscode(passcode: string): Promise<string> {
  const trimmed = passcode.trim();
  const salt = new Uint8Array(SALT_BYTES);
  crypto.getRandomValues(salt);
  const saltHex = bytesToHex(salt);
  const hashHex = await derivePbkdf2Hex(trimmed, salt);
  return `pbkdf2$${saltHex}$${hashHex}`;
}

export async function verifyPasscode(
  passcode: string,
  storedHash: string,
): Promise<boolean> {
  const trimmed = passcode.trim();
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'pbkdf2') {
    return false;
  }

  const salt = hexToBytes(parts[1]);
  const expectedHex = parts[2];
  if (!salt || !expectedHex) {
    return false;
  }

  const actualHex = await derivePbkdf2Hex(trimmed, salt);
  if (actualHex.length !== expectedHex.length) {
    return false;
  }

  let diff = 0;
  for (let i = 0; i < actualHex.length; i++) {
    diff |= actualHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  }
  return diff === 0;
}
