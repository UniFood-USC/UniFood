import { reporteExcelXml, reporteHtml, type DatosExportacion } from '../../domain/reportExport';

// RF-20, RF-23 · Descarga del reporte. El archivo se genera en el teléfono con los pedidos que el
// servicio ya entregó a esa cuenta, y se guarda o comparte desde el menú del sistema: no queda
// publicado en ningún servidor. Las dependencias se inyectan para poder probarlo.
type Share = (uri: string, opciones: { mimeType: string; UTI: string; dialogTitle: string }) => Promise<void>;
type Comunes = { share: Share; available: () => Promise<boolean> };

async function compartir(uri: string, tipo: { mimeType: string; UTI: string }, d: DatosExportacion, deps: Comunes) {
  if (!await deps.available()) throw new Error('Este dispositivo no permite guardar ni compartir archivos.');
  await deps.share(uri, { ...tipo, dialogTitle: d.titulo });
}

type Escribir = (nombre: string, contenido: string, codificacion?: 'base64') => Promise<string>;

// El PDF se pide en base64 y se escribe en la caché de la app con su nombre: en Expo Go el menú de
// compartir no puede leer el archivo en la carpeta donde lo deja el generador de PDF.
export async function exportarPdf(d: DatosExportacion, deps: Comunes & { print: (o: { html: string; base64: boolean }) => Promise<{ base64?: string }>; write: Escribir }) {
  const { base64 } = await deps.print({ html: reporteHtml(d), base64: true });
  if (!base64) throw new Error('No pudimos generar el PDF. Inténtalo de nuevo.');
  const uri = await deps.write(`${d.archivo}.pdf`, base64, 'base64');
  await compartir(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' }, d, deps);
}

export async function exportarExcel(d: DatosExportacion, deps: Comunes & { write: Escribir }) {
  const uri = await deps.write(`${d.archivo}.xls`, reporteExcelXml(d));
  await compartir(uri, { mimeType: 'application/vnd.ms-excel', UTI: 'com.microsoft.excel.xls' }, d, deps);
}
