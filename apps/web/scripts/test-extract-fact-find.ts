/**
 * One-off test: extract fact-find fields from a sample PDF.
 * Usage: npx tsx scripts/test-extract-fact-find.ts [path-to.pdf] [--applicant CLIENT1|CLIENT2|JOINT]
 */
import fs from 'node:fs';
import path from 'node:path';
import type { ExtractApplicantTarget } from '@ko/types';
import { extractFactFindFromDocument } from '../lib/ai/extractFactFindFromDocument';

function parseCliArgs(argv: string[]) {
  let pdfPath: string | undefined;
  let applicant: ExtractApplicantTarget = 'CLIENT1';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--applicant' && argv[i + 1]) {
      const candidate = argv[i + 1].toUpperCase();
      if (candidate === 'CLIENT1' || candidate === 'CLIENT2' || candidate === 'JOINT') {
        applicant = candidate;
      }
      i += 1;
    } else if (!arg.startsWith('--') && !pdfPath) {
      pdfPath = arg;
    }
  }

  return {
    pdfPath:
      pdfPath ||
      path.join(process.env.USERPROFILE || process.env.HOME || '', 'Downloads', 'credit_report_2_david_osei.pdf'),
    applicant,
  };
}

async function main() {
  const { pdfPath, applicant } = parseCliArgs(process.argv.slice(2));

  if (!fs.existsSync(pdfPath)) {
    console.error('PDF not found:', pdfPath);
    process.exit(1);
  }

  if (!process.env.OPENROUTER_API_KEY?.trim()) {
    console.error('OPENROUTER_API_KEY is not set. Add it to apps/web/.env.local');
    process.exit(1);
  }

  const buffer = fs.readFileSync(pdfPath);
  console.log('Extracting from:', pdfPath);
  console.log('Applicant target:', applicant);
  console.log('Model:', process.env.OPENROUTER_MODEL || 'google/gemini-2.0-flash-001');
  console.log('---');

  const result = await extractFactFindFromDocument({
    buffer,
    filename: path.basename(pdfPath),
    mimeType: 'application/pdf',
    documentCategory: 'Adverse credit',
    applicant,
  });

  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
