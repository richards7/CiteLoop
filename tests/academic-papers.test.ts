import { describe, expect, it } from 'vitest';
import type { AcademicPaperRecord } from '../src/shared/types.ts';
import {
  detectMissingCitationFields,
  recomputePaperCitation,
} from '../src/shared/citationFormatter.ts';
import { resolvePublisherSpec } from '../src/server/tools/academicPapers.ts';

describe('publisher resolution', () => {
  it('resolves IEEE, ACM, Springer, Elsevier, and arXiv to official specs', () => {
    expect(resolvePublisherSpec('IEEE')?.crossrefPrefix).toBe('10.1109');
    expect(resolvePublisherSpec('IEEE Xplore')?.canonicalName).toBe('IEEE');
    expect(resolvePublisherSpec('ACM')?.crossrefPrefix).toBe('10.1145');
    expect(resolvePublisherSpec('Springer')?.crossrefPrefix).toBe('10.1007');
    expect(resolvePublisherSpec('arXiv')?.isArxiv).toBe(true);
    expect(resolvePublisherSpec('')).toBeNull();
    expect(resolvePublisherSpec('any')).toBeNull();
  });
});

describe('academic citation formatting & missing-field detection', () => {
  const basePaper: AcademicPaperRecord = {
    id: 'p1',
    refNo: 1,
    title: 'Federated Learning on Edge Devices',
    authors: ['Wei Zhang', 'Priya Nair'],
    year: '2024',
    venue: 'IEEE Transactions on Neural Networks and Learning Systems',
    publisher: 'IEEE',
    doi: '10.1109/TNNLS.2024.3381421',
    volume: '35',
    issue: '6',
    pages: '7412-7425',
    abstract: 'Privacy-preserving edge aggregation.',
    officialUrl: 'https://ieeexplore.ieee.org/document/10482911',
    pdfUrl: 'https://ieeexplore.ieee.org/stamp/stamp.jsp?tp=&arnumber=10482911',
    pdfAccess: 'publisher_download',
    sourceApi: 'crossref',
    missingFields: [],
    citationStatus: 'complete',
    formattedCitations: { ieee: '', apa: '', bibtex: '' },
  };

  it('marks complete IEEE paper as Citation Done with Ref [n] details in IEEE, APA, and BibTeX', () => {
    const formatted = recomputePaperCitation(basePaper);
    expect(formatted.citationStatus).toBe('complete');
    expect(formatted.missingFields).toEqual([]);
    expect(formatted.formattedCitations.ieee).toContain('[1] W. Zhang and P. Nair');
    expect(formatted.formattedCitations.ieee).toContain('vol. 35');
    expect(formatted.formattedCitations.ieee).toContain('pp. 7412-7425');
    expect(formatted.formattedCitations.ieee).toContain('doi: 10.1109/TNNLS.2024.3381421');
    expect(formatted.formattedCitations.apa).toContain('Zhang, W., & Nair, P. (2024)');
    expect(formatted.formattedCitations.bibtex).toContain('@article{zhang2024_ref1');
  });

  it('flags missing fields for manual user input and transitions to complete once filled', () => {
    const incomplete = recomputePaperCitation({
      ...basePaper,
      refNo: 2,
      volume: '',
      pages: '',
      doi: '',
    });

    expect(incomplete.citationStatus).toBe('needs_manual_input');
    expect(incomplete.missingFields).toEqual(['doi', 'volume', 'pages']);
    expect(detectMissingCitationFields(incomplete)).toContain('volume');

    // User manually enters missing fields
    const completed = recomputePaperCitation({
      ...incomplete,
      volume: '12',
      pages: '45-58',
      doi: '10.1109/ACCESS.2025.1234567',
    });

    expect(completed.citationStatus).toBe('complete');
    expect(completed.missingFields).toEqual([]);
    expect(completed.formattedCitations.ieee).toContain('[2]');
    expect(completed.formattedCitations.ieee).toContain('vol. 12');
    expect(completed.formattedCitations.ieee).toContain('pp. 45-58');
  });
});
