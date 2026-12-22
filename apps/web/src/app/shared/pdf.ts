import { PAPER_MM, type PaperSize, paperPx } from './paper';

/** What an office printer prints at. */
const DPI = 300;
const PT_PER_MM = 72 / 25.4;

/**
 * One page drawn on screen, as a PDF of that page: exactly what the preview
 * shows and the printer prints, because it is the same element. The page is
 * a picture at print resolution, so Persian reads right in any PDF viewer
 * with no font of its own.
 */
export async function elementPdf(element: HTMLElement, paper: PaperSize): Promise<Blob> {
  const { width, height, gray } = await drawGray(element, paper);
  return new Blob([pagePdf(paper, width, height, await deflate(gray))], {
    type: 'application/pdf',
  });
}

/** A one-page PDF holding one greyscale picture, `deflated`, edge to edge. */
export function pagePdf(
  paper: PaperSize,
  width: number,
  height: number,
  deflated: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const w = (PAPER_MM[paper].width * PT_PER_MM).toFixed(2);
  const h = (PAPER_MM[paper].height * PT_PER_MM).toFixed(2);
  const draw = `q ${w} 0 0 ${h} 0 0 cm /Page Do Q`;
  const text = new TextEncoder();
  const objects: (string | Uint8Array)[][] = [
    ['<< /Type /Catalog /Pages 2 0 R >>'],
    ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
    [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents 4 0 R ` +
        '/Resources << /XObject << /Page 5 0 R >> >> >>',
    ],
    [`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`],
    [
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
        '/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode ' +
        `/Length ${deflated.length} >>\nstream\n`,
      deflated,
      '\nendstream',
    ],
  ];

  const parts: Uint8Array[] = [];
  let at = 0;
  const write = (part: string | Uint8Array): void => {
    const bytes = typeof part === 'string' ? text.encode(part) : part;
    parts.push(bytes);
    at += bytes.length;
  };
  const offsets: number[] = [];
  write('%PDF-1.4\n');
  objects.forEach((object, i) => {
    offsets.push(at);
    write(`${i + 1} 0 obj\n`);
    object.forEach(write);
    write('\nendobj\n');
  });
  const xref = at;
  write(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  offsets.forEach((offset) => write(`${String(offset).padStart(10, '0')} 00000 n \n`));
  write(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const pdf = new Uint8Array(at);
  let filled = 0;
  for (const part of parts) {
    pdf.set(part, filled);
    filled += part.length;
  }
  return pdf;
}

/** The element at print resolution, one byte of grey a pixel. */
async function drawGray(
  element: HTMLElement,
  paper: PaperSize,
): Promise<{ width: number; height: number; gray: Uint8Array<ArrayBuffer> }> {
  const px = paperPx(paper);
  const width = Math.round((PAPER_MM[paper].width / 25.4) * DPI);
  const height = Math.round((PAPER_MM[paper].height / 25.4) * DPI);

  const copy = element.cloneNode(true) as HTMLElement;
  freezeStyles(element, copy);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${px.width} ${px.height}"><style>${await embeddedFaces(element)}</style>` +
    `<foreignObject width="100%" height="100%">` +
    `${new XMLSerializer().serializeToString(copy)}</foreignObject></svg>`;

  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No 2d canvas');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);

  const rgba = context.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (rgba[p] * 77 + rgba[p + 1] * 151 + rgba[p + 2] * 28) >> 8;
  }
  return { width, height, gray };
}

/** An SVG picture sees none of the page's stylesheets, so each element carries its own. */
function freezeStyles(source: Element, copy: Element): void {
  const style = getComputedStyle(source);
  let css = '';
  for (const name of Array.from(style)) css += `${name}:${style.getPropertyValue(name)};`;
  copy.setAttribute('style', css);
  Array.from(source.children).forEach((child, i) => freezeStyles(child, copy.children[i]));
}

/** Nor its fonts: the faces the element is set in, regular and bold, written into the picture. */
async function embeddedFaces(element: Element): Promise<string> {
  const family = getComputedStyle(element).fontFamily.split(',')[0].replace(/["']/g, '').trim();
  const faces = Array.from(document.styleSheets)
    .flatMap((sheet) =>
      Array.from(sheet.cssRules).map((rule) => ({ rule, base: sheet.href ?? document.baseURI })),
    )
    .filter((face): face is { rule: CSSFontFaceRule; base: string } => {
      if (!(face.rule instanceof CSSFontFaceRule)) return false;
      const { style } = face.rule;
      return (
        style.getPropertyValue('font-family').replace(/["']/g, '').trim() === family &&
        ['400', '700'].includes(style.getPropertyValue('font-weight'))
      );
    });
  const written = await Promise.all(
    faces.map(async ({ rule, base }) => {
      const url = /url\(["']?([^"')]+)/.exec(rule.style.getPropertyValue('src'))?.[1];
      if (!url) return '';
      const file = await (await fetch(new URL(url, base))).blob();
      return (
        `@font-face{font-family:"${family}";` +
        `font-weight:${rule.style.getPropertyValue('font-weight')};src:url(${await dataUrl(file)})}`
      );
    }),
  );
  return written.join('');
}

function dataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('Font not read'));
    reader.readAsDataURL(file);
  });
}

async function deflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const packed = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(packed).arrayBuffer());
}
