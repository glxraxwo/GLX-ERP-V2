// After an invoice, quotation or estimate is saved, its PDF downloads and opens in a new tab
// by itself (same idea as Save Sheet on the manual paysheet).
//
// Use:
//   const pdfTab = openPdfTab('invoice');            // inside the click, right before the save request
//   ...save...
//   downloadAndOpenDocumentPdf({ ... , pdfTab });    // save worked
//   closePdfTab(pdfTab);                             // save failed
import { createRef } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import toast from 'react-hot-toast';

import api from '../api/axios';
import DocumentPrintView from '../components/print/DocumentPrintView';
import { generateElementPDF, buildDocumentFileName, getDocumentPartyName, waitForImages } from './dataExport';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The tab must be opened inside the click, before the save, or the browser blocks it as a pop-up.
export const openPdfTab = (label = 'document') => {
    try {
        const tab = window.open('', '_blank');
        if (tab) tab.document.write(`<title>Preparing PDF...</title><p style="font-family:sans-serif;padding:24px">Saving the ${label} and preparing the PDF...</p>`);
        return tab;
    } catch {
        return null;
    }
};

export const closePdfTab = (tab) => {
    try { tab?.close(); } catch { /* already closed */ }
};

const isProformaInvoice = (d) => d?.invoiceType === 'proforma' || /^PI|\/PI\//.test(d?.invoiceNumber || '');

/**
 * Makes the same PDF as the Download PDF button (letterhead included) for a document that was just saved,
 * downloads it and shows it in pdfTab. It draws the document in its own hidden area, not in the page,
 * so it still finishes if the user closes the SMS window and the form goes away meanwhile.
 * Never throws: the document is already saved, so a PDF problem is only shown as a message.
 */
export const downloadAndOpenDocumentPdf = async ({ docId, docType, savedDoc, queryClient, pdfTab }) => {
    const toastId = `auto-pdf-${docId}`;
    const isInvoice = docType === 'invoice';
    let host = null;
    let root = null;
    toast.loading('Preparing PDF...', { id: toastId });
    try {
        const [fullDoc, settings] = await Promise.all([
            // The save response does not carry every field the print layout needs (creator's signature etc.)
            api.get(isInvoice ? `/invoices/${docId}` : `/crm/quotations/${docId}`).then((r) => r.data?.data).catch(() => null),
            queryClient.fetchQuery({
                queryKey: ['settings'],
                queryFn: async () => (await api.get('/settings')).data,
            }).then((r) => r?.data).catch(() => undefined),
        ]);
        const doc = fullDoc || savedDoc;
        if (!doc) throw new Error('Document not found');
        const printDoc = { ...doc, documentType: isInvoice ? 'invoice' : (doc.documentType || docType) };

        host = document.createElement('div');
        host.style.cssText = 'position:fixed;left:-9999px;top:0;width:210mm;pointer-events:none;z-index:-100';
        document.body.appendChild(host);
        root = createRoot(host);
        const viewRef = createRef();
        const draw = () => root.render(
            <QueryClientProvider client={queryClient}>
                <DocumentPrintView
                    ref={viewRef}
                    document={{ ...printDoc }}
                    companyInfo={settings}
                    hideToolbar={true}
                    hideLetterheadHeader={false}
                />
            </QueryClientProvider>
        );
        draw();
        for (let i = 0; i < 50 && !viewRef.current; i++) await sleep(50);
        if (!viewRef.current) throw new Error('Print view not ready');
        // While the PDF tab is in front, this page is in the background and the browser does not report
        // size changes. Draw again once the logo/signature/photos are loaded so the pages split correctly.
        await waitForImages(host);
        draw();
        await sleep(100);

        const pdf = await generateElementPDF(viewRef.current);
        if (!pdf) throw new Error('PDF was not created');

        const typeName = isInvoice ? (isProformaInvoice(doc) ? 'proforma_invoice' : 'invoice') : printDoc.documentType;
        const number = isInvoice ? doc.invoiceNumber : (doc.quoteNumber || doc.quotationCode);
        pdf.save(buildDocumentFileName(typeName, number, getDocumentPartyName(doc)));

        const url = URL.createObjectURL(pdf.output('blob'));
        setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
        if (pdfTab) {
            if (!pdfTab.closed) pdfTab.location.href = url;
            toast.success('PDF downloaded', { id: toastId });
        } else {
            toast('PDF downloaded. Allow pop-ups for this site to open it automatically too.', { id: toastId, icon: 'ℹ️' });
        }
    } catch (err) {
        console.error('Auto PDF error:', err);
        closePdfTab(pdfTab);
        toast.error('Saved, but the PDF could not be prepared. Use Download PDF.', { id: toastId });
    } finally {
        root?.unmount();
        host?.remove();
    }
};
