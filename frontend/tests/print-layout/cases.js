// Document shapes used by the print/PDF layout test.
// Fixed cases copy real documents that broke before; random cases cover everything else.

const lorryDesc = [
  'Body Model : HIGH DENSITY SHEET Cargo Box ( JAPAN MODEL )', 'Vehicle Model : New Sri Lanka Mahindra Bolero',
  ...Array.from({ length: 18 }, (_, i) => `${String(i + 1).padStart(2, '0')}. Some body part item description number ${i + 1} with a few extra words to make it realistic`),
  '', 'MADE IN GLX SRI LANKA', '',
  'We are a Trusted Japanese Model CARGO & REFRIGERATION Truck Body Manufacturing Company in Sri lanka for 15 years.',
  'We are also licensed by the Department of Motor Transport (RMV) to Design / Manufacture Truck Bodies for 9 Consecutive Years Since 2016.',
  '--------------------------------------------------------',
  'WARRANTY JAPAN MODEL CARGO BOX', '10 Years For Body Structure ( Condition Apply )', '10 Years Full Body Waterproofing ( Condition Apply )',
  '03 Years For All Doors ( Condition Apply )', 'No Warranty : Rubber Beading / Plywood Sheets / Aluminium Sheet or Cladding Sheets',
  'Every 6 Months you Should Come to GLX TRUCK BODY ENGINEERS and Check your Vehicle Body and Update your Warranty Card... Thanks...!',
  'ORIGINAL RMB Outside Body Dimensions', 'Length - 10 feet 9 inch', 'Width - 6 feet', 'Height - 5 feet 6 inch', 'Special Note :',
].join('\n');

const longTerms = '* 50% Advance Payment with the Firm Order.\nඇණවුම සමඟ 50% අත්තිකාරම් ගෙවිය යුතුය.\n\n* Balance Payment on Completion of Work\nඉතිරි මුදල වැඩ නිම කිරීමෙන් පසු ගෙවිය යුතුය.\n\nAccount Details :\n\nAccount Name - GLX Truck Body Engineers\nAccount No - 1000000000\nBank Name - Nations Trust Bank Ja-Ela Branch';

const mk = (name, desc, price, disc) => ({ productName: name, description: desc, quantity: 1, unitPrice: price, discountAmount: disc || 0 });
const base = (type) => ({
  _id: 'test', documentType: type, ...(type === 'invoice' ? { invoiceNumber: 'TEST/INV/1' } : { quoteNumber: type === 'estimate' ? 'TEST/EST/1' : 'TEST/QT/1' }),
  customerName: 'Test Customer (Pvt) Ltd', customerAddress: 'No. 1, Test Road, Colombo', customerPhone: '0770000000', vehicleNo: 'WP AB-1234',
  createdAt: '2026-12-04T10:00:00Z', date: '2026-12-04T10:00:00Z', branch: 'JA-ELA',
  conditionOfPayments: 'a). 50% Advance\nb). Balance on completion', warrantyCondition: 'a). Please see description\nb). Warranty card',
});

const photo = (n) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#cbd5e1"/><text x="400" y="300" font-size="80" text-anchor="middle">Photo ${n}</text></svg>`)}`;
const words = (n) => Array.from({ length: n }, (_, i) => ['body', 'sheet', 'door', 'panel', 'frame', 'beading', 'waterproof'][i % 7]).join(' ');

export const fixedCases = {
  // 2 items + long Sinhala/bank terms: page 1 used to show only 1 item
  ceylonQuotation: { ...base('quotation'), conditionOfPayments: longTerms + '\nBranch Code - 001\nPlease send the payment slip to 0770000000\nCheques should be written to GLX Truck Body Engineers\nOnline transfers: use the quotation number as the reference\nPrices are valid only for the period stated below\nMaterial prices may change without notice\nWork starts after the advance payment is received\nDelivery time depends on chassis availability', warrantyCondition: 'a). Please see the Description.\nb). Warranty Will be Issued with the Invoice.\nc). Warranty card must be presented for service.', items: [
    mk('Cargo Lorry Body DOOR Reconstruction', '( Without Lock / Door Only )\n01.Waterproof Shutter Board\n02.Powder Coated Zinc Alloy 0.4mm Sheet\n03.PVC Original Door Beading', 135000, 15000),
    mk('Extra Works Inside Panels', 'Laying 2mm MS Sheeting to a Height of 2 feet inside the Body.\n( 2 Side Board & Front Panel )', 15000, 1000)] },
  // one very long description: used to make an almost blank PDF page with only the Discount row
  lorryInvoice: { ...base('invoice'), items: [mk('LORRY BODY 8.5 MODEL', lorryDesc, 675000, 125000), mk('WARRANTY JAPAN MODEL', 'Ten years', 0)] },
  fourteenItems: { ...base('quotation'), items: Array.from({ length: 14 }, (_, i) => mk(`Item ${i + 1}`, i % 3 === 0 ? 'Line a\nLine b\nLine c' : 'Short desc', 10000 * (i + 1), i % 2 ? 1000 : 0)) },
  fiftyShort: { ...base('estimate'), items: Array.from({ length: 50 }, (_, i) => mk(`Item ${i + 1}`, `desc ${i + 1}`, 1000, i % 4 ? 0 : 100)) },
  twoSmall: { ...base('quotation'), items: [mk('A', 'a', 100), mk('B', 'b', 200)] },
  // Warranty tick box off: no Warranty row (17 Dec)
  // Long remark must wrap under its own first line (18 Dec)
  longRemarks: { ...base('quotation'), remarks: 'Please note that the body colour, door handles and side lamps will be fitted as per the sample shown at the yard. ' .repeat(3) + '\nSecond paragraph of the remark.', items: [mk('A', 'a', 100)] },
  longRemarksInvoice: { ...base('invoice'), remarks: 'Vehicle released after full inspection and customer test drive, all items explained to the driver. '.repeat(2), items: [mk('A', 'a', 100)] },
  warrantyOffInvoice: { ...base('invoice'), showWarranty: false, items: [mk('A', 'a', 100)] },
  warrantyOff: { ...base('quotation'), showWarranty: false, items: [mk('A', 'a', 100), mk('B', 'b', 200)] },
  warrantyOnEstimate: { ...base('estimate'), showWarranty: true, warrantyCondition: '10 Years For Body Structure\n03 Years For All Doors', items: Array.from({ length: 9 }, (_, i) => mk(`Item ${i + 1}`, 'Line a\nLine b', 1000)) },
  // one paragraph with no line breaks that is taller than a whole page
  giantParagraph: { ...base('quotation'), items: [mk('Giant paragraph item', words(2500), 50000, 500), mk('Small item', 'one line', 1000)] },
  // one "word" with no spaces at all, longer than a page
  giantNoSpaces: { ...base('invoice'), items: [mk('No spaces item', 'X'.repeat(9000), 1000)] },
  // very long terms (longer than one page)
  hugeTerms: { ...base('quotation'), conditionOfPayments: Array.from({ length: 70 }, (_, i) => `${i + 1}. Payment rule number ${i + 1} - ${words(12)}`).join('\n'), warrantyCondition: Array.from({ length: 30 }, (_, i) => `${i + 1}). Warranty rule ${i + 1}`).join('\n'), items: [mk('A', 'a', 100), mk('B', 'b', 200)] },
  hugeWarrantyInvoice: { ...base('invoice'), warrantyCondition: words(3000), items: [mk('A', 'a', 100)] },
  // very long customer name and address
  longCustomer: { ...base('quotation'), customerName: 'Very Long Customer Name '.repeat(8), customerAddress: 'No. 123, Very Long Address Road, Some Town, '.repeat(10), items: Array.from({ length: 20 }, (_, i) => mk(`Item ${i + 1}`, 'desc', 1000)) },
  // photo attachments: 1, 2 and many
  onePhoto: { ...base('quotation'), numberPlateImage: photo(1), items: [mk('A', 'a', 100)] },
  twoPhotos: { ...base('quotation'), numberPlateImage: photo(1), lorryBodyImage: photo(2), items: [mk('A', 'a', 100)] },
  manyPhotos: { ...base('estimate'), numberPlateImage: photo(1), lorryBodyImage: photo(2), photos: Array.from({ length: 11 }, (_, i) => photo(i + 3)), items: Array.from({ length: 12 }, (_, i) => mk(`Item ${i + 1}`, 'desc', 1000)) },
  // a huge number of items
  items400: { ...base('invoice'), laborCost: 2500, items: Array.from({ length: 400 }, (_, i) => mk(`Item ${i + 1}`, i % 10 === 0 ? 'Line a\nLine b\nLine c\nLine d\nLine e' : '', 1000, i % 7 ? 0 : 50)) },
  twoHugeWithLabor: { ...base('quotation'), laborCost: 5000, items: [mk('Body 1', lorryDesc, 1), mk('Body 2', lorryDesc + '\n' + lorryDesc, 1, 10)] },
};

// Small seeded random generator so failures can be repeated with the same seed
const rng = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };

export const randomCase = (seed) => {
  const r = rng(seed + 1);
  const pick = (n) => Math.floor(r() * n);
  const lines = lorryDesc.split('\n');
  const nItems = 1 + pick(r() < 0.7 ? 8 : 40);
  const items = Array.from({ length: nItems }, (_, i) => {
    const kind = r();
    const nLines = kind < 0.4 ? 0 : kind < 0.8 ? 1 + pick(4) : kind < 0.95 ? 5 + pick(20) : 25 + pick(30);
    let desc = Array.from({ length: nLines }, (_, k) => lines[(k + i) % lines.length]).join('\n');
    if (r() < 0.05) desc += '\n' + words(200 + pick(1500)); // sometimes a long paragraph with no line breaks
    return mk(`Random item ${i + 1}`, desc, 1000 + pick(100000), r() < 0.4 ? pick(5000) : 0);
  });
  const type = ['quotation', 'estimate', 'invoice'][pick(3)];
  const nPhotos = r() < 0.15 ? 1 + pick(14) : 0;
  const longTermsPick = r() < 0.1 ? Array.from({ length: 10 + pick(60) }, (_, k) => `${k + 1}. Rule ${words(5 + pick(15))}`).join('\n') : null;
  return { ...base(type), photos: Array.from({ length: nPhotos }, (_, k) => photo(k + 1)), ...(longTermsPick ? { conditionOfPayments: longTermsPick } : {}), customerAddress: r() < 0.1 ? 'Long address line, '.repeat(5 + pick(20)) : base(type).customerAddress, laborCost: r() < 0.2 ? 5000 : 0, conditionOfPayments: r() < 0.4 ? longTerms : base(type).conditionOfPayments, ...(longTermsPick ? { conditionOfPayments: longTermsPick } : {}), items };
};
