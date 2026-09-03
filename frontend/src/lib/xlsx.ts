// Generador mínimo de archivos .xlsx sin dependencias: un XLSX es un ZIP con
// XML adentro. Se usa el método STORE (sin compresión), suficiente para
// informes de campo, y celdas con texto en línea o número.
type Celda = string | number | null | undefined;

export interface Hoja {
  nombre: string; // máx. 31 caracteres, sin \ / ? * [ ] :
  filas: Celda[][];
}

const escaparXml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Caracteres de control inválidos en XML 1.0
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');

function xmlHoja(filas: Celda[][]): string {
  const cuerpo = filas
    .map((fila) => {
      const celdas = fila
        .map((v) => {
          if (v == null || v === '') return '<c/>';
          if (typeof v === 'number' && Number.isFinite(v)) return `<c><v>${v}</v></c>`;
          return `<c t="inlineStr"><is><t xml:space="preserve">${escaparXml(String(v))}</t></is></c>`;
        })
        .join('');
      return `<row>${celdas}</row>`;
    })
    .join('');
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetData>${cuerpo}</sheetData></worksheet>`
  );
}

function nombreHojaSeguro(nombre: string, i: number): string {
  const limpio = nombre.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31);
  return limpio || `Hoja${i + 1}`;
}

// ─── ZIP sin compresión ───
const tablaCrc = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(datos: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < datos.length; i++) c = tablaCrc[(c ^ datos[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function u16(n: number): number[] { return [n & 0xff, (n >> 8) & 0xff]; }
function u32(n: number): number[] { return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff]; }

function zip(archivos: { ruta: string; contenido: string }[]): Blob {
  const codificador = new TextEncoder();
  const partes: Uint8Array[] = [];
  const central: number[] = [];
  let offset = 0;

  for (const { ruta, contenido } of archivos) {
    const nombre = codificador.encode(ruta);
    const datos = codificador.encode(contenido);
    const crc = crc32(datos);
    const cabecera = new Uint8Array([
      ...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0),
      ...u32(crc), ...u32(datos.length), ...u32(datos.length),
      ...u16(nombre.length), ...u16(0),
    ]);
    partes.push(cabecera, nombre, datos);
    central.push(
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0),
      ...u32(crc), ...u32(datos.length), ...u32(datos.length),
      ...u16(nombre.length), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0),
      ...u32(offset), ...nombre,
    );
    offset += cabecera.length + nombre.length + datos.length;
  }

  const fin = new Uint8Array([
    ...u32(0x06054b50), ...u16(0), ...u16(0),
    ...u16(archivos.length), ...u16(archivos.length),
    ...u32(central.length), ...u32(offset), ...u16(0),
  ]);
  return new Blob([...partes, new Uint8Array(central), fin] as BlobPart[], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

/** Arma el libro .xlsx con una hoja por entrada. */
export function generarXlsx(hojas: Hoja[]): Blob {
  const tipos =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    hojas
      .map(
        (_h, i) =>
          `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
      )
      .join('') +
    '</Types>';

  const relsRaiz =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const libro =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets>' +
    hojas
      .map(
        (h, i) =>
          `<sheet name="${escaparXml(nombreHojaSeguro(h.nombre, i))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`
      )
      .join('') +
    '</sheets></workbook>';

  const relsLibro =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    hojas
      .map(
        (_h, i) =>
          `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
      )
      .join('') +
    '</Relationships>';

  return zip([
    { ruta: '[Content_Types].xml', contenido: tipos },
    { ruta: '_rels/.rels', contenido: relsRaiz },
    { ruta: 'xl/workbook.xml', contenido: libro },
    { ruta: 'xl/_rels/workbook.xml.rels', contenido: relsLibro },
    ...hojas.map((h, i) => ({
      ruta: `xl/worksheets/sheet${i + 1}.xml`,
      contenido: xmlHoja(h.filas),
    })),
  ]);
}

/** Descarga el libro en el dispositivo. */
export function descargarXlsx(hojas: Hoja[], nombreArchivo: string) {
  const url = URL.createObjectURL(generarXlsx(hojas));
  const a = document.createElement('a');
  a.href = url;
  a.download = nombreArchivo;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
