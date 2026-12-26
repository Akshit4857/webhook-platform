import { z } from "zod";

export const createEventSchema = z.object({
  type: z.string().min(1, "type is required"),
  payload: z.record(z.unknown()),
});

export type CreateEventInput = z.infer<typeof createEventSchema>;

export const createEndpointSchema = z.object({
  url: z
    .string()
    .url("must be a valid URL")
    .refine(
      (u) => u.startsWith("http://") || u.startsWith("https://"),
      "url must use http or https"
    ),
});

export type CreateEndpointInput = z.infer<typeof createEndpointSchema>;

export const signTestSchema = z.object({
  endpointId: z.string().min(1, "endpointId is required"),
  payload: z.record(z.unknown()),
});

export type SignTestInput = z.infer<typeof signTestSchema>;

export const createDeliverySchema = z.object({
  eventId: z.string().min(1, "eventId is required"),
  endpointId: z.string().min(1, "endpointId is required"),
});

export type CreateDeliveryInput = z.infer<typeof createDeliverySchema>;
