import { z } from 'zod';

const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid ID');

// Optional text that may also arrive as null from saved records (e.g. a blank address city)
const optText = z.string().nullish();

const addressSchema = z.object({
    label: optText,
    attentionTo: optText,
    line1: optText,
    line2: optText,
    city: optText,
    state: optText,
    country: optText,
    postalCode: optText,
    phone: optText,
    deliveryInstructions: optText,
    isDefault: z.boolean().nullish(),
});

const contactSchema = z.object({
    name: optText,
    designation: optText,
    email: z.string().email().optional().or(z.literal('')),
    phone: optText,
    role: z.enum(['owner', 'purchasing', 'accounts', 'logistics', 'other']).optional(),
    isPrimary: z.boolean().nullish(),
    notes: optText,
});

export const createCustomerSchema = z.object({
    customerType: z.enum(['company', 'individual']).optional(),
    businessType: z.enum(['wholesaler', 'retailer', 'distributor', 'reseller', 'end_user', 'other']).optional(),

    companyName: z.string().max(200).optional(),
    displayName: z.string().min(1, 'Display name required').max(100),
    firstName: z.string().optional(),
    lastName: z.string().optional(),

    tags: z.array(z.string()).optional(),

    businessRegistrationNumber: z.string().optional(),
    taxRegistrationNumber: z.string().optional(),
    idNumber: z.string().optional(),
    whatsappNumber: z.string().optional(),
    industry: z.string().optional(),

    primaryContact: z.object({
        name: optText,
        email: z.string().email().nullish().or(z.literal('')),
        phone: optText,
        mobile: optText,
    }).optional(),

    contacts: z.array(contactSchema).optional(),
    billingAddress: addressSchema.optional(),
    shippingAddresses: z.array(addressSchema).optional(),

    assignedSalesRep: objectId.nullish().or(z.literal('')),

    paymentTerms: z.object({
        type: z.enum(['advance', 'cod', 'credit']).optional(),
        creditDays: z.number().min(0).optional(),
        creditLimit: z.number().min(0).optional(),
    }).optional(),

    defaultDiscountPercent: z.number().min(0).max(100).optional(),

    status: z.enum(['active', 'inactive', 'blacklisted', 'on_hold', 'prospect']).optional(),
    blacklistReason: z.string().optional(),
    notes: z.string().max(2000).optional(),
    internalNotes: z.string().max(2000).optional(),
});

export const updateCustomerSchema = createCustomerSchema.partial();