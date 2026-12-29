/** Opens WhatsApp with the message ready to send. Without a phone number, WhatsApp asks who to send it to. */
export function whatsappUrl(message: string, phone: string | null): string {
  return `https://wa.me/${phone?.replace(/\D/g, "") ?? ""}?text=${encodeURIComponent(message)}`;
}
