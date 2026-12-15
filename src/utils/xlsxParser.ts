import JSZip from 'jszip';

function colLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

/**
 * Parses an Office Open XML (.xlsx) ArrayBuffer into headers and string rows
 * using JSZip + browser DOMParser (zero vulnerable third-party SheetJS dependencies).
 */
export async function parseXlsxArrayBuffer(
  buffer: ArrayBuffer
): Promise<{ headers: string[]; rows: string[][] }> {
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser();

  // 1. Load shared strings table if present
  const sharedStrings: string[] = [];
  const sstFile = zip.file('xl/sharedStrings.xml');
  if (sstFile) {
    const sstXml = await sstFile.async('string');
    const sstDoc = parser.parseFromString(sstXml, 'application/xml');
    const siNodes = Array.from(sstDoc.getElementsByTagName('si'));
    for (const si of siNodes) {
      const tNodes = Array.from(si.getElementsByTagName('t'));
      sharedStrings.push(tNodes.map((t) => t.textContent || '').join(''));
    }
  }

  // 2. Locate first worksheet XML
  const sheetFile =
    zip.file('xl/worksheets/sheet1.xml') ||
    zip.file(/^xl\/worksheets\/sheet\d+\.xml$/i)[0];
  if (!sheetFile) {
    throw new Error('No worksheet found inside the .xlsx workbook.');
  }

  const sheetXml = await sheetFile.async('string');
  const sheetDoc = parser.parseFromString(sheetXml, 'application/xml');
  const rowNodes = Array.from(sheetDoc.getElementsByTagName('row'));

  const matrix: string[][] = [];
  let maxCols = 0;

  for (const rowNode of rowNodes) {
    const rowValues: string[] = [];
    const cellNodes = Array.from(rowNode.getElementsByTagName('c'));
    let fallbackCol = 0;

    for (const cell of cellNodes) {
      const ref = cell.getAttribute('r') || '';
      const colMatch = ref.match(/^([A-Z]+)/i);
      const colIdx = colMatch ? colLettersToIndex(colMatch[1].toUpperCase()) : fallbackCol;
      fallbackCol = colIdx + 1;

      const cellType = cell.getAttribute('t') || '';
      let val = '';

      if (cellType === 's') {
        const vNode = cell.getElementsByTagName('v')[0];
        const sIdx = Number(vNode?.textContent ?? -1);
        val = sIdx >= 0 && sIdx < sharedStrings.length ? sharedStrings[sIdx] : '';
      } else if (cellType === 'inlineStr') {
        const tNodes = Array.from(cell.getElementsByTagName('t'));
        val = tNodes.map((t) => t.textContent || '').join('');
      } else if (cellType === 'b') {
        const vNode = cell.getElementsByTagName('v')[0];
        val = vNode?.textContent === '1' ? 'TRUE' : 'FALSE';
      } else {
        const vNode = cell.getElementsByTagName('v')[0];
        val = vNode?.textContent ?? '';
      }

      rowValues[colIdx] = val.trim();
      if (colIdx + 1 > maxCols) maxCols = colIdx + 1;
    }

    if (rowValues.some((v) => v && v.trim() !== '')) {
      matrix.push(rowValues);
    }
  }

  if (matrix.length < 2) {
    throw new Error('Spreadsheet must contain a header row and at least 1 data row.');
  }

  const headers: string[] = [];
  for (let i = 0; i < maxCols; i++) {
    headers.push((matrix[0][i] || '').trim() || `Column ${i + 1}`);
  }

  const rows: string[][] = matrix.slice(1).map((r) => {
    const normalized: string[] = [];
    for (let i = 0; i < headers.length; i++) {
      normalized.push((r[i] || '').trim());
    }
    return normalized;
  });

  return { headers, rows };
}
