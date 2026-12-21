// CRM constants and small pure helpers (no DOM), so they can be tested on their own.
export const STAGES = ["lead", "review", "waiting_customer", "waiting_payment", "customer", "lost", "dormant"];
export const EVENT_KINDS = ["order_submitted", "review_approved", "review_revised", "customer_accepted", "payment_paid", "payment_failed",
  "interaction_call", "interaction_meeting", "interaction_message"];

// A manual stage can hide a newer order. Show what the orders say next to it, and flag a live order under "lost" or "dormant".
export function stageNote(customer) {
  if (!customer.stage_override || customer.stage_override === customer.derived_stage) return null;
  const live = ["lost", "dormant"].includes(customer.stage_override) && ["review", "waiting_customer", "waiting_payment"].includes(customer.derived_stage);
  return { derived: customer.derived_stage, attention: live };
}

export const CONTACT_KINDS = ["call", "meeting", "message"];

export function parseTags(text) {
  return String(text || "").split(/[,\u060c\n]/).map((t) => t.trim()).filter(Boolean);
}

export function tagsText(tags) {
  return (tags || []).join(", ");
}

// The server decides what is overdue; this only picks the CSS class for a task row.
export function taskClass(task) {
  return task.done ? "crm-done" : task.overdue ? "crm-overdue" : "";
}
