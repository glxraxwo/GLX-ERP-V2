import React, { useRef, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import DocumentPrintView from '../../src/components/print/DocumentPrintView';
import { generateElementPDF } from '../../src/utils/dataExport';
import { fixedCases, randomCase } from './cases';

const qc = new QueryClient();
const params = new URLSearchParams(location.search);
const name = params.get('case');
const doc = name.startsWith('random-') ? randomCase(Number(name.slice(7))) : fixedCases[name];
const lang = params.get('lang') === 'si';
const noHeader = params.get('noHeader') === '1';

function App() {
  const ref = useRef(null);
  useEffect(() => {
    window.__root = ref;
    window.__doc = doc;
    window.__makePdf = async () => (await generateElementPDF(ref.current)).getNumberOfPages();
  }, []);
  return <DocumentPrintView ref={ref} document={doc} companyInfo={{}} hideToolbar useSinhalaLanguage={lang} hideLetterheadHeader={noHeader} />;
}
createRoot(document.getElementById('root')).render(<QueryClientProvider client={qc}><App /></QueryClientProvider>);
