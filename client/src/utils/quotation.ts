import { planOptions, type PlanDuration } from "./planDuration";

/**
 * Quotation: an estimate we fill in and download for a school. It stands alone on purpose. It is
 * not saved, makes no API calls, and never touches schools, batches, codes or bills.
 */

/** One discount on the quotation. Every quotation can have none, one or many. */
export interface QuotationDiscount {
  id: number;
  /** A name from DISCOUNT_OPTIONS, OTHER_DISCOUNT, or "" while nothing is chosen yet. */
  choice: string;
  /** The name typed by hand when the choice is OTHER_DISCOUNT. */
  customName: string;
  percent: string;
}

/** Names offered in the dropdown, with the percentage filled in to start (it can be changed). */
export const DISCOUNT_OPTIONS: ReadonlyArray<{ name: string; percent: number }> = [
  { name: "Founding School Discount", percent: 8 },
  { name: "Pay Ahead Discount", percent: 5 },
  { name: "Whole School Discount", percent: 10 },
  { name: "Big Campus Discount", percent: 5 },
  { name: "Sister School Discount", percent: 5 },
  { name: "Two-Year Partner Discount", percent: 10 },
  { name: "Early Renewal Discount", percent: 5 },
  { name: "New Session Offer", percent: 5 },
  { name: "Refer a School Discount", percent: 5 },
  { name: "Safe Campus Discount", percent: 5 },
  { name: "Girls' Safety Discount", percent: 8 },
  { name: "Community School Discount", percent: 15 },
];

export const OTHER_DISCOUNT = "OTHER";

export const discountName = (discount: QuotationDiscount) =>
  (discount.choice === OTHER_DISCOUNT ? discount.customName : discount.choice).trim();

export interface QuotationForm {
  schoolName: string;
  contactName: string;
  contactPhone: string;
  contactEmail: string;
  address: string;
  number: string;
  date: string;
  codes: string;
  plan: PlanDuration;
  /** Used only when the plan is CUSTOM. */
  customMonths: string;
  amountPerCode: string;
  discounts: QuotationDiscount[];
  notes: string;
  /** Adds the CensorX for Schools document after the quotation. */
  schoolDocument: boolean;
}

export interface QuotationAmounts {
  codes: number;
  months: number;
  rate: number;
  gross: number;
  /** Each discount worked out on the subtotal, in the order they were added. */
  discounts: Array<{ name: string; percent: number; amount: number }>;
  /** All discounts together. */
  discountPercent: number;
  discount: number;
  total: number;
  /** What one code costs per month after the discount. */
  effectiveRate: number;
}

export const quotationPlans = planOptions;

export const PLAN_LABEL: Record<PlanDuration, string> = {
  MONTHLY: "Monthly",
  THREE_MONTHS: "3 months",
  SIX_MONTHS: "6 months",
  YEARLY: "Yearly",
  CUSTOM: "Custom",
};

const PLAN_MONTHS: Record<Exclude<PlanDuration, "CUSTOM">, number> = {
  MONTHLY: 1,
  THREE_MONTHS: 3,
  SIX_MONTHS: 6,
  YEARLY: 12,
};

const MAX_CODES = 100_000;
const MAX_MONTHS = 60;

const round2 = (value: number) => Math.round(value * 100) / 100;

export function planMonths(form: Pick<QuotationForm, "plan" | "customMonths">): number {
  return form.plan === "CUSTOM" ? Number(form.customMonths) || 0 : PLAN_MONTHS[form.plan];
}

/** Same sums as a batch bill: codes x price per code per month x months, less the discounts. */
export function quotationAmounts(form: QuotationForm): QuotationAmounts {
  const codes = Math.max(0, Number(form.codes) || 0);
  const months = Math.max(0, planMonths(form));
  const rate = round2(Math.max(0, Number(form.amountPerCode) || 0));
  const gross = round2(codes * rate * months);
  const discounts = form.discounts
    .map((item) => {
      const percent = round2(Math.min(100, Math.max(0, Number(item.percent) || 0)));
      return { name: discountName(item) || "Discount", percent, amount: round2((gross * percent) / 100) };
    })
    .filter((item) => item.percent > 0);
  const discountPercent = round2(discounts.reduce((sum, item) => sum + item.percent, 0));
  const discount = round2(discounts.reduce((sum, item) => sum + item.amount, 0));
  const total = Math.max(0, round2(gross - discount));
  return {
    codes,
    months,
    rate,
    gross,
    discounts,
    discountPercent,
    discount,
    total,
    effectiveRate: codes > 0 && months > 0 ? round2(total / codes / months) : 0,
  };
}

/** Curly quotes and long dashes pasted from Word or WhatsApp become plain ones; the rupee sign becomes INR. */
export function pdfText(value: string): string {
  return value
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐-―]/g, "-")
    .replace(/…/g, "...")
    .replace(/•/g, "-")
    .replace(/₹\s*/g, "INR ")
    .replace(/[   \t]/g, " ")
    .replace(/[​-‍﻿]/g, "")
    .replace(/\r\n?/g, "\n")
    .trim();
}

/** The PDF's built-in fonts only have English / Western letters; anything else prints as garbage. */
const printable = (value: string) => !/[^\n\x20-\x7E¡-ÿ]/.test(pdfText(value));

/** Returns a message for the first problem, or null when the quotation can be made. */
export function validateQuotation(form: QuotationForm): string | null {
  if (form.schoolName.trim().length < 2) return "Enter the school name.";
  if (form.contactEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.contactEmail.trim())) return "Enter a valid email address.";

  const codes = Number(form.codes);
  if (!Number.isInteger(codes) || codes < 1) return "Enter the number of codes as a whole number above 0.";
  if (codes > MAX_CODES) return `The number of codes can be at most ${MAX_CODES.toLocaleString("en-IN")}.`;
  const months = planMonths(form);
  if (!Number.isInteger(months) || months < 1 || months > MAX_MONTHS) return `Months must be a whole number from 1 to ${MAX_MONTHS}.`;
  if (!(Number(form.amountPerCode) > 0)) return "Enter the amount per code per month.";
  for (const [index, item] of form.discounts.entries()) {
    if (!item.choice) return `Choose discount ${index + 1}, or remove it.`;
    if (!discountName(item)) return `Enter a name for discount ${index + 1}.`;
    const percent = Number(item.percent);
    if (!(percent > 0) || percent > 100) return `Enter a percentage above 0 and up to 100 for ${discountName(item)}.`;
  }
  if (!(quotationAmounts(form).total > 0)) return "The discounts together must be less than 100%.";

  if (!form.number.trim()) return "Enter a quotation number.";
  if (!form.date) return "Choose the quotation date.";

  const texts: Array<[string, string]> = [
    ["school name", form.schoolName],
    ["contact person", form.contactName],
    ["phone", form.contactPhone],
    ["email", form.contactEmail],
    ["address", form.address],
    ["quotation number", form.number],
    ...form.discounts.map((item): [string, string] => ["discount name", discountName(item)]),
    ["notes", form.notes],
  ];
  const bad = texts.find(([, value]) => !printable(value));
  if (bad) return `Type the ${bad[0]} in English letters. Other scripts and emojis cannot be printed in the PDF.`;
  return null;
}

/** 5400 -> "5,400.00" (Indian digit grouping). */
export function money(value: number) {
  return new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
}

/** YYYY-MM-DD -> "12 Dec 2026". */
export function prettyDate(value: string) {
  return new Date(`${value}T00:00:00Z`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

export const monthsText = (months: number) => `${months} month${months === 1 ? "" : "s"}`;

// Amount in words, Indian system. Same wording as the bills (server/src/services/invoiceModel.ts).
const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function belowHundred(n: number) {
  return n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
}

function belowThousand(n: number) {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds ? `${ONES[hundreds]} Hundred` : "", rest ? belowHundred(rest) : ""].filter(Boolean).join(" ");
}

function integerInWords(n: number): string {
  if (n === 0) return "Zero";
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1000);
  const rest = n % 1000;
  return [
    crore ? `${integerInWords(crore)} Crore` : "",
    lakh ? `${belowHundred(lakh)} Lakh` : "",
    thousand ? `${belowHundred(thousand)} Thousand` : "",
    rest ? belowThousand(rest) : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function amountInWords(value: number) {
  const totalPaise = Math.round(value * 100);
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;
  return `Indian Rupees ${integerInWords(rupees)}${paise ? ` and ${belowHundred(paise)} Paise` : ""} Only`;
}
