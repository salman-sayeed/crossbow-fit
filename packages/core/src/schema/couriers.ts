import { z } from "zod";
import { COURIER_PROVIDERS } from "../constants.ts";

export const courierProviderSchema = z.enum(COURIER_PROVIDERS);

/** POST /api/phone-check: a phone (Customers lookup) or an order number (order page, so a masked phone never reaches the browser). */
export const phoneCheckInput = z
  .object({
    phone: z.string().trim().min(1).max(20).optional(),
    orderNo: z.string().trim().min(1).max(20).optional(),
    force: z.boolean().optional(),
  })
  .refine((v) => !!v.phone !== !!v.orderNo, { message: "Give a phone or an order number", path: ["phone"] });

/** POST /api/integrations/:provider/enabled */
export const integrationEnabledInput = z.object({ enabled: z.boolean() });

const location = z.object({
  cityId: z.number().int().positive(),
  zoneId: z.number().int().positive(),
  areaId: z.number().int().positive().nullable(),
  label: z.string().trim().max(120).default(""),
});
const weight = z.number().int().min(1).max(25_000);
const note = z.string().trim().max(250).nullable().optional();

/** POST /api/orders/:no/courier/preview */
export const courierPreviewInput = z.object({ provider: courierProviderSchema });

/** POST /api/orders/:no/courier/book: only from the Confirm click. */
export const courierBookInput = z.object({
  provider: courierProviderSchema,
  weightGrams: weight,
  note,
  location: location.nullable(),
});

export const courierCancelInput = z.object({ reason: z.string().trim().min(3).max(199) });
export const courierReturnInput = z.object({ weightGrams: weight.optional(), note });
/** 0 = our mistake (free); otherwise the fee the customer pays the rider. */
export const courierExchangeInput = z.object({ collectableAmount: z.number().int().min(0).max(100_000), weightGrams: weight.optional(), note });

/** POST /api/integrations/:provider/config (Carrybee: pickup store) */
export const integrationConfigInput = z.object({ storeId: z.string().trim().min(1).max(64).nullable(), storeName: z.string().trim().max(120).optional() });
/** POST /api/integrations/default */
export const defaultCourierInput = z.object({ provider: courierProviderSchema.nullable() });
