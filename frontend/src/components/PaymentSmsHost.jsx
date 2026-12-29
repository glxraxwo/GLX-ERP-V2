import React, { useEffect, useState } from 'react';
import ShareDocumentSmsModal from './ShareDocumentSmsModal';
import { setPaymentSmsWindow } from '../utils/paymentSmsWindow';

// Shows the shared SMS window for payment receipts and cancellations, one at a time.
export default function PaymentSmsHost() {
    const [queue, setQueue] = useState([]);
    const current = queue[0];

    useEffect(() => {
        setPaymentSmsWindow((sms) => new Promise((resolve) => {
            setQueue((q) => [...q, { sms, resolve }]);
        }));
        return () => setPaymentSmsWindow(null);
    }, []);

    if (!current) return null;
    const { sms, resolve } = current;
    return (
        <ShareDocumentSmsModal
            key={`${sms.paymentId}-${sms.kind}`}
            isOpen
            onClose={() => { setQueue((q) => q.slice(1)); resolve(); }}
            documentId={sms.paymentId}
            documentType="payment"
            paymentSms={sms}
            defaultPhone={sms.phone || ''}
            isPostAction
            actionTitle={sms.kind === 'cancelled' ? 'Payment Cancelled' : 'Payment Saved'}
            zIndex="z-[9990]"
        />
    );
}
