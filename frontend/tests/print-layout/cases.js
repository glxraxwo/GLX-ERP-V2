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
    const desc = Array.from({ length: nLines }, (_, k) => lines[(k + i) % lines.length]).join('\n');
    return mk(`Random item ${i + 1}`, desc, 1000 + pick(100000), r() < 0.4 ? pick(5000) : 0);
  });
  const type = ['quotation', 'estimate', 'invoice'][pick(3)];
  return { ...base(type), laborCost: r() < 0.2 ? 5000 : 0, conditionOfPayments: r() < 0.4 ? longTerms : base(type).conditionOfPayments, items };
};
