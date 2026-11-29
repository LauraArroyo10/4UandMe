export const PRIVATE_FILES_BUCKET = '4ume-private-project-files';
export const MAX_PROJECT_FILE_BYTES = 25 * 1024 * 1024;

type FormatRule = { extensions: string[]; mimeTypes: string[] };

const FORMAT_RULES: Record<string, FormatRule> = {
  PDF: { extensions: ['pdf'], mimeTypes: ['application/pdf'] },
  DOCX: { extensions: ['docx'], mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip'] },
  PNG: { extensions: ['png'], mimeTypes: ['image/png'] },
  JPG: { extensions: ['jpg', 'jpeg'], mimeTypes: ['image/jpeg'] },
  MP4: { extensions: ['mp4'], mimeTypes: ['video/mp4'] },
  MP3: { extensions: ['mp3'], mimeTypes: ['audio/mpeg', 'audio/mp3'] },
  ZIP: { extensions: ['zip'], mimeTypes: ['application/zip', 'application/x-zip-compressed'] },
  CSV: { extensions: ['csv'], mimeTypes: ['text/csv', 'application/csv', 'text/plain'] },
  STEP: { extensions: ['step', 'stp'], mimeTypes: ['application/step', 'model/step', 'text/plain', 'application/octet-stream'] },
  STL: { extensions: ['stl'], mimeTypes: ['model/stl', 'application/sla', 'application/octet-stream'] },
  OBJ: { extensions: ['obj'], mimeTypes: ['model/obj', 'text/plain', 'application/octet-stream'] },
  GLB: { extensions: ['glb'], mimeTypes: ['model/gltf-binary', 'application/octet-stream'] },
};

export type ProjectFileDescriptor = { name: string; type: string; size: number };
export type HashedProjectFile = { slot: number; sha256: string };

export function validateProjectFileDescriptor(
  file: ProjectFileDescriptor,
  acceptedFormats: string[],
  maxBytes = MAX_PROJECT_FILE_BYTES,
): string | null {
  if (file.size <= 0) return 'El archivo está vacío.';
  if (file.size > maxBytes) return `El archivo supera el límite de ${Math.floor(maxBytes / (1024 * 1024))} MB.`;
  const format = projectFileFormat(file.name, acceptedFormats);
  const rule = format ? FORMAT_RULES[format] : undefined;
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!rule) return `El formato .${extension || 'desconocido'} no está permitido en este avance.`;
  if (file.type && !rule.mimeTypes.includes(file.type.toLowerCase())) return 'El tipo MIME del archivo no coincide con el formato declarado.';
  return null;
}

export function projectFileFormat(name: string, acceptedFormats: string[]): string | null {
  const extension = name.split('.').pop()?.toLowerCase() ?? '';
  return acceptedFormats.map((format) => format.toUpperCase()).find((format) => FORMAT_RULES[format]?.extensions.includes(extension)) ?? null;
}

export function projectFileMimeType(name: string, acceptedFormats: string[], declaredMime = ''): string | null {
  const format = projectFileFormat(name, acceptedFormats);
  const rule = format ? FORMAT_RULES[format] : undefined;
  if (!rule) return null;
  if (declaredMime && rule.mimeTypes.includes(declaredMime.toLowerCase())) return declaredMime.toLowerCase();
  return rule.mimeTypes[0] ?? null;
}

export function hasExpectedFileSignature(format: string, bytes: Uint8Array): boolean {
  const normalized = format.toUpperCase();
  const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  const text = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 4096))).replace(/^\uFEFF/, '').trimStart();
  switch (normalized) {
    case 'PDF': return starts(0x25, 0x50, 0x44, 0x46, 0x2d);
    case 'DOCX': return isZip(bytes) && includesAscii(bytes, 'word/document.xml');
    case 'PNG': return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case 'JPG': return starts(0xff, 0xd8, 0xff);
    case 'MP4': return bytes.length >= 12 && ascii(bytes, 4, 4) === 'ftyp';
    case 'MP3': return starts(0x49, 0x44, 0x33) || (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    case 'ZIP': return isZip(bytes);
    case 'CSV': return bytes.length > 0 && !bytes.includes(0) && !text.startsWith('%PDF-');
    case 'STEP': return /^ISO-10303-21\s*;/i.test(text);
    case 'STL': return /^solid\b/i.test(text) || isBinaryStl(bytes);
    case 'OBJ': return /^(?:#.*\n\s*)*(?:v|vt|vn|f|o|g|mtllib)\s+/m.test(text);
    case 'GLB': return starts(0x67, 0x6c, 0x54, 0x46) && bytes.length >= 12 && new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(4, true) === 2;
    default: return false;
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const input = Uint8Array.from(bytes);
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', input.buffer));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function deliveryHashForFiles(files: HashedProjectFile[], expectedCount: number): Promise<string> {
  const ordered = [...files].sort((a, b) => a.slot - b.slot);
  if (ordered.length !== expectedCount || ordered.some((file, index) => file.slot !== index + 1 || !/^[0-9a-f]{64}$/i.test(file.sha256))) {
    throw new Error(`Se requieren exactamente ${expectedCount} archivos finales completos para registrar la entrega.`);
  }
  if (ordered.length === 1) return ordered[0].sha256.toLowerCase();
  const hashes = ordered.flatMap(({ sha256 }) => Array.from(sha256.match(/.{2}/g)!, (byte) => Number.parseInt(byte, 16)));
  return sha256Hex(Uint8Array.from(hashes));
}

function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && [[0x03, 0x04], [0x05, 0x06], [0x07, 0x08]].some(([a, b]) => bytes[2] === a && bytes[3] === b);
}

function includesAscii(bytes: Uint8Array, needle: string): boolean {
  return new TextDecoder('latin1').decode(bytes).includes(needle);
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

function isBinaryStl(bytes: Uint8Array): boolean {
  if (bytes.length < 84) return false;
  const triangles = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(80, true);
  return 84 + triangles * 50 === bytes.length;
}
