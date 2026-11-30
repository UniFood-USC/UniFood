import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import type { DatosExportacion } from '../../domain/reportExport';
import { exportarExcel, exportarPdf } from './exportReport';

// Módulos de Expo (SDK 58, incluidos en Expo Go) para generar y compartir el archivo en el teléfono.
// Escribe en la caché de la app, que el menú de compartir sí puede leer.
async function escribir(nombre: string, contenido: string, codificacion?: 'base64') {
  const file = new File(Paths.cache, nombre);
  file.create({ overwrite: true });
  await file.write(contenido, codificacion ? { encoding: codificacion } : undefined);
  return file.uri;
}
const comunes = { share: Sharing.shareAsync, available: Sharing.isAvailableAsync, write: escribir };

export const exportarNativo = {
  pdf: (d: DatosExportacion) => exportarPdf(d, { ...comunes, print: options => Print.printToFileAsync(options) }),
  excel: (d: DatosExportacion) => exportarExcel(d, comunes),
};
