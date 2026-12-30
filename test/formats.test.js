import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { extractText } from 'unpdf';
import { redactDocument, resolveFormat } from '../src/formats/index.js';

async function createSamplePdf(lines) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let y = 740;
  for (const line of lines) {
    page.drawText(line, { x: 50, y, size: 12, font });
    y -= 20;
  }
  doc.setAuthor('Jordan Rivera');
  doc.setTitle('Intake 123-45-6789');
  return Buffer.from(await doc.save());
}

describe('format handlers', () => {
  it('resolves supported formats by extension and MIME type', () => {
    assert.equal(resolveFormat({ key: 'uploads/intake.PDF' }), 'pdf');
    assert.equal(resolveFormat({ key: 'a/b/file.csv' }), 'csv');
    assert.equal(resolveFormat({ key: 'blob', contentType: 'application/json; charset=utf-8' }), 'json');
    assert.equal(resolveFormat({ key: 'image.png' }), null);
  });

  it('redacts plain text and markdown documents', async () => {
    const md = '# Intake\nContact: jordan@example.com\nSSN: 123-45-6789\n';
    const result = await redactDocument(md, { format: 'md', mode: 'tag' });
    const out = result.output.toString('utf8');
    assert.equal(result.contentType, 'text/markdown; charset=utf-8');
    assert.ok(out.includes('# Intake'));
    assert.ok(out.includes('[EMAIL]'));
    assert.ok(out.includes('[SSN]'));
    assert.equal(result.findings.length, 2);
  });

  it('redacts CSV preserving header row, commas, and quotes', async () => {
    const csv =
      'name,email,notes\n"Rivera, Jordan",jordan@example.com,"SSN 123-45-6789, verified"\n';
    const result = await redactDocument(csv, { format: 'csv', mode: 'tag' });
    const out = result.output.toString('utf8');
    assert.ok(out.startsWith('name,email,notes\n'));
    assert.ok(out.includes('"Rivera, Jordan"'));
    assert.ok(out.includes('[EMAIL]'));
    assert.ok(out.includes('[SSN]'));
    assert.ok(!out.includes('123-45-6789'));
    assert.equal(result.findings.length, 2);
  });

  it('redacts nested JSON strings while preserving types and keys', async () => {
    const json = JSON.stringify({
      id: 42,
      active: true,
      note: null,
      profile: {
        email: 'alex@example.org',
        phones: ['(805) 555-0192'],
      },
    });
    const result = await redactDocument(json, { format: 'json', mode: 'partial' });
    const parsed = JSON.parse(result.output.toString('utf8'));
    assert.equal(parsed.id, 42);
    assert.equal(parsed.active, true);
    assert.equal(parsed.note, null);
    assert.equal(parsed.profile.email, 'a***@example.org');
    assert.equal(parsed.profile.phones[0], '***-***-0192');
    assert.equal(result.findings.length, 2);
  });

  it('extracts text, masks PII, and strips metadata in PDF documents', async () => {
    const pdfBytes = await createSamplePdf([
      'Applicant Intake Summary',
      'Email: jordan.rivera@example.com',
      'SSN: 123-45-6789',
      'Card: 4111-1111-1111-1111',
    ]);
    const result = await redactDocument(pdfBytes, { format: 'pdf', mode: 'tag' });
    assert.equal(result.contentType, 'application/pdf');
    assert.equal(result.findings.length, 3);

    // Re-parse redacted PDF and confirm original PII and metadata are absent
    const extracted = await extractText(new Uint8Array(result.output), { mergePages: true });
    const text = Array.isArray(extracted.text) ? extracted.text.join('\n') : extracted.text;
    assert.ok(text.includes('[EMAIL]'));
    assert.ok(text.includes('[SSN]'));
    assert.ok(text.includes('[CREDIT_CARD]'));
    assert.ok(!text.includes('123-45-6789'));
    assert.ok(!text.includes('jordan.rivera@example.com'));

    const reloaded = await PDFDocument.load(result.output);
    assert.equal(reloaded.getAuthor(), '');
    assert.equal(reloaded.getTitle(), 'Redacted Document');
  });
});
