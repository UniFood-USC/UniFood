import * as ImagePicker from 'expo-image-picker';

// RF-16 · Selector de fotos para Android e iOS con expo-image-picker (incluido en Expo Go; no requiere
// permiso para abrir la galería). La versión web vive en pickImage.web.ts.
export type ImagenElegida = { formato: string; bytes: number; datos: string; uri: string };

// El formato se toma de los primeros bytes reales; el servicio vuelve a comprobarlo (solo JPG o PNG).
function formatoDe(base64: string, declarado?: string | null) {
  if (base64.startsWith('/9j/')) return 'image/jpeg';
  if (base64.startsWith('iVBOR')) return 'image/png';
  return declarado || 'application/octet-stream';
}

export async function pickImage(): Promise<ImagenElegida | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], base64: true, quality: 0.7, allowsMultipleSelection: false });
  if (result.canceled || !result.assets?.length) return null;
  const { uri, base64, mimeType } = result.assets[0];
  if (!base64) throw new Error('No pudimos leer la foto. Elige otra imagen.');
  return { formato: formatoDe(base64, mimeType), bytes: Math.floor(base64.length * 3 / 4), datos: base64, uri };
}
