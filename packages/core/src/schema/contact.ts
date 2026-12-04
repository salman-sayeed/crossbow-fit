import { z } from "zod";
import { CONTACT_MESSAGE_STATUSES, CONTACT_TOPIC_IDS } from "../constants.ts";
import { bdPhone } from "./common.ts";

/** Store: POST /api/contact. `website` is the honeypot (must stay empty). */
export const contactMessageInput = z.object({
  name: z.string().trim().min(2, "Enter your name").max(80, "Name is too long"),
  phone: bdPhone,
  topic: z.enum(CONTACT_TOPIC_IDS, { error: "Choose a topic" }),
  message: z.string().trim().min(10, "Write at least 10 characters").max(1000, "Keep it under 1000 characters"),
  website: z.string().max(0).optional(),
  turnstileToken: z.string().max(2048).optional(),
});
export type ContactMessageInput = z.infer<typeof contactMessageInput>;

/** Admin: POST /api/messages/:id/status. */
export const contactMessageStatusInput = z.object({ status: z.enum(CONTACT_MESSAGE_STATUSES) });
