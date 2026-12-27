/**
 * Stage A WhatsApp messages: fixed, non-clinical templates that staff send from the clinic's
 * WhatsApp Business app. Only the first name, clinic name, date/time and clinic phone are filled in.
 * Template editing in settings comes later; keep these in code until then.
 */
export const WHATSAPP_REASONS = [
  { key: "appointment_reminder", label: "Appointment reminder" },
  { key: "appointment_confirmation", label: "Confirm appointment" },
  { key: "after_treatment_check", label: "After-treatment check" },
  { key: "recall", label: "Recall: time for next visit" },
] as const;
export type WhatsappReason = typeof WHATSAPP_REASONS[number]["key"];
export type WhatsappLanguage = "en" | "ne";

type MessageInput = { reason: WhatsappReason; fullName: string; clinic: { name: string; phone?: string | null }; atIso?: string | null; language?: WhatsappLanguage };

export function firstName(fullName: string) {
  return fullName.trim().split(/\s+/)[0] ?? "";
}

function when(atIso: string) {
  const at = new Date(atIso);
  const date = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", year: "numeric" }).format(at);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kathmandu", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  return { date, time };
}

/** Builds the message text. Deliberately takes no notes, procedures or other clinical fields. */
export function buildWhatsappMessage({ reason, fullName, clinic, atIso, language = "en" }: MessageInput) {
  const name = firstName(fullName);
  const clinicName = clinic.name.trim() || (language === "ne" ? "क्लिनिक" : "the clinic");
  const phone = clinic.phone?.trim() || "";
  const at = atIso ? when(atIso) : null;
  if (language === "ne") {
    const hello = name ? `नमस्ते ${name},` : "नमस्ते,";
    const call = phone ? ` वा ${phone} मा फोन गर्नुहोस्।` : "।";
    const slot = at ? `${at.date} ${at.time} बजे` : "आउँदो मिति";
    switch (reason) {
      case "appointment_reminder": return `${hello} ${clinicName} मा तपाईंको अपोइन्टमेन्ट ${slot} छ। परिवर्तन गर्न यहीँ जवाफ दिनुहोस्${call}`;
      case "appointment_confirmation": return `${hello} ${clinicName} मा तपाईंको अपोइन्टमेन्ट ${slot} को लागि बुक भएको छ। पुष्टि गर्न YES लेखेर जवाफ दिनुहोस्${call}`;
      case "after_treatment_check": return `${hello} ${clinicName} बाट हालैको भेटपछि तपाईंको हालखबर सोध्न सम्पर्क गरेका हौं। केही आवश्यक भए यहीँ जवाफ दिनुहोस्${call}`;
      case "recall": return `${hello} ${clinicName} मा अर्को भेटको समय भयो। समय मिलाउन यहीँ जवाफ दिनुहोस्${call}`;
    }
  }
  const hello = name ? `Namaste ${name},` : "Namaste,";
  const call = phone ? ` or call us on ${phone}.` : ".";
  const slot = at ? `on ${at.date} at ${at.time}` : "soon";
  switch (reason) {
    case "appointment_reminder": return `${hello} this is a reminder of your appointment at ${clinicName} ${slot}. To change it, please reply here${call}`;
    case "appointment_confirmation": return `${hello} your appointment at ${clinicName} is booked ${slot}. Please reply YES to confirm. To change it, reply here${call}`;
    case "after_treatment_check": return `${hello} ${clinicName} is checking in after your recent visit. How are you feeling? Please reply here if you need anything${call}`;
    case "recall": return `${hello} it is time for your next visit at ${clinicName}. Please reply here to choose a time${call}`;
  }
}

/** `https://wa.me/<digits>?text=<encoded>`, or null when there is no number. */
export function whatsappLink(e164: string | null | undefined, text: string) {
  const digits = e164?.replace(/\D+/g, "") ?? "";
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : null;
}

export function suggestedWhatsappReason(context: { upcomingVisitAtIso: string | null; visitAtIso: string | null }): WhatsappReason {
  if (context.upcomingVisitAtIso) return "appointment_reminder";
  return context.visitAtIso ? "after_treatment_check" : "recall";
}

/** Whether a reason refers to a booked appointment (uses its date/time and links the log to it). */
export function isAppointmentReason(reason: WhatsappReason) {
  return reason === "appointment_reminder" || reason === "appointment_confirmation";
}

type HistoryItem = { atIso: string; label: string; channel?: string | null; direction?: string | null; result?: string | null };

/** Sent and replied are separate: a sent message waits until staff record a later reply. */
export function whatsappHistoryLabel(item: HistoryItem, all: HistoryItem[]) {
  if (item.channel !== "whatsapp") return item.label;
  if (item.direction === "inbound" && item.result === "reached") return "Client replied on WhatsApp";
  if (item.direction === "outbound" && !item.result) {
    const replied = all.some(other => other.channel === "whatsapp" && other.direction === "inbound" && other.result === "reached" && other.atIso > item.atIso);
    return replied ? "WhatsApp sent, client replied" : "WhatsApp sent, waiting for reply";
  }
  return item.label;
}
