import { createWorker, PSM, type Block } from 'tesseract.js';
import { readWarrant, screenshotWarrantText } from './warrant';
import { recognizeSupports, joinWrappedSkillRows, type OcrRow } from './recognize-supports';

function skillLines(blocks: Block[] | null): OcrRow[] {
  return joinWrappedSkillRows(blocks?.flatMap(block => block.paragraphs.flatMap(paragraph => paragraph.lines)) ?? []);
}

export function panelRegions(width: number, height: number) {
  const rectangle = (left: number, top: number, wide: number, tall: number) => ({
    left: Math.floor(width * left),
    top: Math.floor(height * top),
    width: Math.max(1, Math.floor(width * wide)),
    height: Math.max(1, Math.floor(height * tall)),
  });
  return {
    header: rectangle(.24, 0, .42, .105),
    nameplate: rectangle(.30, .004, .40, .043),
    buildLine: rectangle(.246, .045, .40, .032),
    skills: rectangle(.17, .60, .319, .32),
    wideSkills: rectangle(.13, .61, .359, .38),
  };
}

export async function scanWarrantScreenshot(file: File) {
  const image = await createImageBitmap(file);
  const regions = panelRegions(image.width, image.height);
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d', { willReadFrequently: true })!.drawImage(image, 0, 0);
  image.close();
  const worker = await createWorker('eng');
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
    const { data: header } = await worker.recognize(file, { rectangle: regions.header });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const { data: cropped } = await worker.recognize(file, { rectangle: regions.skills }, { blocks: true });
    let lines = skillLines(cropped.blocks);
    const rowText = (rows: OcrRow[]) => rows.map(row => row.text.trim()).join('\n');
    let text = screenshotWarrantText(header.text, rowText(lines));
    if (readWarrant(text).groups.length < 6) {
      const { data: wide } = await worker.recognize(file, { rectangle: regions.wideSkills }, { blocks: true });
      const wideLines = skillLines(wide.blocks);
      const alternative = screenshotWarrantText(header.text, rowText(wideLines));
      if (readWarrant(alternative).groups.length > readWarrant(text).groups.length) {
        lines = wideLines;
        text = alternative;
      }
    }
    if (/^Build:/m.test(text)) {
      await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE });
      const { data: name } = await worker.recognize(file, { rectangle: regions.nameplate });
      text = screenshotWarrantText(header.text, rowText(lines), name.text);
      const parsed = readWarrant(text);
      if (!parsed.level) {
        const { data: build } = await worker.recognize(file, { rectangle: regions.buildLine });
        const alternative = screenshotWarrantText(`${parsed.name ?? ''}\n${build.text}`, rowText(lines), name.text);
        const corrected = readWarrant(alternative);
        if (corrected.build?.id === parsed.build?.id && corrected.level) text = alternative;
      }
      return await recognizeSupports(canvas, text, lines);
    }
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT });
    const { data: fallback } = await worker.recognize(file);
    return { text: screenshotWarrantText(header.text, fallback.text) || text, unresolvedBySkill: {}, inferredBySkill: {} };
  } finally {
    await worker.terminate();
  }
}
