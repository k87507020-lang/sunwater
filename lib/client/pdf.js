// 在瀏覽器解析 PDF（pdf.js 從 CDN 載入），PDF 檔本身不上傳
const VER = '4.10.38';
const ROOT = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${VER}/`;

function loadPdfjs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (window.__pdfjsLoading) return window.__pdfjsLoading;
  window.__pdfjsLoading = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('pdf.js 載入逾時，請檢查網路')), 20000);
    window.__pdfjsReady = (lib) => {
      clearTimeout(timer);
      lib.GlobalWorkerOptions.workerSrc = ROOT + 'build/pdf.worker.min.mjs';
      window.pdfjsLib = lib;
      resolve(lib);
    };
    const s = document.createElement('script');
    s.type = 'module';
    s.textContent = `import * as lib from '${ROOT}build/pdf.min.mjs'; window.__pdfjsReady(lib);`;
    document.head.appendChild(s);
  });
  return window.__pdfjsLoading;
}

// 回傳每頁文字陣列
export async function extractPdfPages(file) {
  const lib = await loadPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await lib.getDocument({
    data,
    cMapUrl: ROOT + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: ROOT + 'standard_fonts/',
  }).promise;
  const pages = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    let s = '';
    for (const it of tc.items) {
      if (!('str' in it)) continue;
      s += it.str;
      if (it.hasEOL) s += '\n';
    }
    pages.push(s);
  }
  return pages;
}
