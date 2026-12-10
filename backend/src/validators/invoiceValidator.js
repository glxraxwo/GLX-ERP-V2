import { z } from 'zod';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/);

const invoiceLineSchema = z.object({
    productId: objectId.optional(),
    productCode: z.string().optional(),
    productName: z.string().min(1),
    description: z.string().optional(),
    quantity: z.coerce.number().min(0.01),
    unitOfMeasure: z.string().optional(),
    unitPrice: z.coerce.number(), // allows negative unit prices for trade-in / exchange items
    discountPercent: z.coerce.number().min(0).max(100).optional(),
    discountAmount: z.coerce.number().min(0).optional(),
    taxRate: z.coerce.number().min(0).optional(),
    taxable: z.boolean().optional(),
    salesOrderLineId: objectId.optional(),
    notes: z.string().optional(),
    // Set by the Add Item box when the description was edited: copy it back to the catalog product
    saveDescriptionToProduct: z.boolean().optional(),
});

export const createInvoiceSchema = z.object({
    customerId: objectId.optional(),
    customerName: z.string().optional(),
    customerPhone: z.string().optional(),
    customerEmail: z.string().optional(),
    customerAddress: z.string().optional(),
    invoiceType: z.enum(['standard', 'proforma', 'service', 'commercial']).optional(),
    salesOrderIds: z.array(objectId).optional(),
    invoiceDate: z.string().optional(),
    dueDate: z.string().optional(),
    items: z.array(invoiceLineSchema).min(1),
    shippingCost: z.coerce.number().min(0).optional(),
    otherCharges: z.coerce.number().min(0).optional(),
    advancePercentage: z.coerce.number().min(0).max(100).optional(),
    advanceAmount: z.coerce.number().min(0).optional(),
    showAdvanceOnInvoice: z.boolean().optional(),
    notes: z.string().optional(),
    internalNotes: z.string().optional(),
    paymentInstructions: z.string().optional(),
    termsAndConditions: z.string().optional(),
    status: z.enum(['draft', 'approved']).optional(),

    // Vehicle & Workshop engineering metadata
    vehicleNo: z.string().optional(),
    vehicleModel: z.string().optional(),
    vehicleOwner: z.string().optional(),
    insuranceCompany: z.string().optional(),
    jobCaption: z.string().optional(),
    introducer: z.string().optional(),
    introducerName: z.string().optional(),
    biller: z.string().optional(),
    billerName: z.string().optional(),
    numberPlateImage: z.string().optional(),
    lorryBodyImage: z.string().optional(),
    photos: z.array(z.string()).optional(),
}).passthrough();

export const updateInvoiceSchema = createInvoiceSchema.partial();

export const createFromSalesOrderSchema = z.object({
    salesOrderIds: z.array(objectId).min(1),
    invoiceDate: z.string().optional(),
    invoiceType: z.enum(['standard', 'proforma']).optional(),
    notes: z.string().optional(),
});