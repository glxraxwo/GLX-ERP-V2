/**
 * "Download the PDF?" question shown after a successful save (manual paysheet, invoice,
 * quotation, estimate). Resolves to true (Yes) or false (No, x or Esc).
 * Plain DOM like the manager SMS question, so every page can simply await it.
 */
let openDialog = null; // only one question at a time

export const askDownloadPdf = (label = 'document') => {
    if (openDialog) return openDialog;
    openDialog = new Promise((resolve) => {
        const isDark = document.documentElement.classList.contains('dark');
        const c = isDark
            ? { card: '#111F33', text: '#E2E8F0', sub: '#94A3B8', border: '#334155', noBg: '#1E293B' }
            : { card: '#FFFFFF', text: '#0F172A', sub: '#475569', border: '#E2E8F0', noBg: '#F1F5F9' };
        const el = (tag, css, text = '') => {
            const node = document.createElement(tag);
            node.style.cssText = css;
            node.textContent = text;
            return node;
        };

        const overlay = el('div', 'position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(2,6,23,0.6);');
        overlay.className = 'no-print';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', 'Download the PDF?');

        const card = el('div', `position:relative;width:100%;max-width:420px;background:${c.card};color:${c.text};border:1px solid ${c.border};border-radius:14px;box-shadow:0 20px 50px rgba(0,0,0,0.35);padding:20px;font-family:inherit;`);
        const title = el('div', 'font-size:16px;font-weight:700;margin-bottom:6px;padding-right:36px;', 'Download the PDF?');
        const titleSi = el('div', 'font-size:14px;font-weight:600;margin-bottom:10px;', 'PDF එක download කරන්නද?');
        const sub = el('div', `font-size:13px;color:${c.sub};margin-bottom:18px;line-height:1.5;`, `The ${label} is saved.`);

        const closeBtn = el('button', `position:absolute;top:10px;right:10px;width:36px;height:36px;border-radius:9px;border:none;background:transparent;color:${c.sub};font-size:24px;line-height:1;cursor:pointer;`, '\u00D7');
        closeBtn.setAttribute('aria-label', 'Close');
        const noBtn = el('button', `padding:10px 16px;border-radius:10px;border:1px solid ${c.border};background:${c.noBg};color:${c.text};font-weight:600;font-size:14px;cursor:pointer;min-height:44px;`, 'No / එපා');
        const yesBtn = el('button', 'padding:10px 16px;border-radius:10px;border:none;background:#059669;color:#fff;font-weight:700;font-size:14px;cursor:pointer;min-height:44px;', 'Yes, download / ඔව්');
        [closeBtn, noBtn, yesBtn].forEach((b) => { b.type = 'button'; });

        const finish = (answer) => {
            document.removeEventListener('keydown', onKey, true);
            overlay.remove();
            openDialog = null;
            resolve(answer);
        };
        const onKey = (e) => {
            if (e.key !== 'Escape' && e.key !== 'Enter') return;
            e.preventDefault();
            e.stopPropagation();
            if (e.repeat) return; // key still held down from the save
            finish(e.key === 'Enter' && document.activeElement !== noBtn && document.activeElement !== closeBtn);
        };

        closeBtn.addEventListener('click', () => finish(false));
        noBtn.addEventListener('click', () => finish(false));
        yesBtn.addEventListener('click', () => finish(true));
        document.addEventListener('keydown', onKey, true);

        const row = el('div', 'display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;');
        row.append(noBtn, yesBtn);
        card.append(closeBtn, title, titleSi, sub, row);
        overlay.append(card);
        document.body.append(overlay);
        setTimeout(() => yesBtn.focus(), 30);
    });
    return openDialog;
};
