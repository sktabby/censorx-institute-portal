import { useRef, useState, type FormEvent, type InputHTMLAttributes } from "react";
import { Download, Plus, X } from "lucide-react";
import PortalLayout from "../../layouts/PortalLayout";
import PageHeader from "../../components/PageHeader";
import Step from "../../components/Step";
import Select from "../../components/Select";
import { formatInr } from "../../components/PaymentStatusBadge";
import { saveBlob } from "../../types/batches";
import { formatDateInput, type PlanDuration } from "../../utils/planDuration";
import {
  DISCOUNT_OPTIONS,
  OTHER_DISCOUNT,
  PLAN_LABEL,
  discountName,
  monthsText,
  quotationAmounts,
  quotationPlans,
  validateQuotation,
  type QuotationDiscount,
  type QuotationForm,
} from "../../utils/quotation";
import { adminNavItems } from "./navItems";

function newQuotation(): QuotationForm {
  const now = new Date();
  const date = formatDateInput(now);
  const time = `${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
  return {
    schoolName: "",
    contactName: "",
    contactPhone: "",
    contactEmail: "",
    address: "",
    number: `QT-${date.replace(/-/g, "")}-${time}`,
    date,
    codes: "",
    plan: "YEARLY",
    customMonths: "",
    amountPerCode: "89",
    discounts: [],
    notes: "",
    schoolDocument: false,
  };
}

/** The portal's logo as a data URL. The quotation is still made without it if it cannot be read. */
async function loadLogo(): Promise<string | null> {
  try {
    const res = await fetch("/censorx-logo.png");
    const blob = await res.blob();
    if (!res.ok || blob.type !== "image/png") return null;
    return await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/**
 * An estimate to hand to a school: fill in the form, download the PDF. Nothing here is saved or
 * sent, and it is not connected to schools, batches, codes or bills.
 */
export default function Quotation() {
  const [form, setForm] = useState(newQuotation);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nextDiscountId = useRef(1);
  const amounts = quotationAmounts(form);

  function update<K extends keyof QuotationForm>(key: K, value: QuotationForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function updateDiscount(id: number, change: Partial<QuotationDiscount>) {
    setForm((current) => ({ ...current, discounts: current.discounts.map((item) => (item.id === id ? { ...item, ...change } : item)) }));
  }

  /** Choosing a name fills in its usual percentage, which can still be changed. */
  function chooseDiscount(id: number, choice: string) {
    const preset = DISCOUNT_OPTIONS.find((option) => option.name === choice);
    updateDiscount(id, { choice, percent: preset ? String(preset.percent) : "" });
  }

  function addDiscount() {
    const id = nextDiscountId.current++;
    setForm((current) => ({ ...current, discounts: [...current.discounts, { id, choice: "", customName: "", percent: "" }] }));
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const problem = validateQuotation(form);
    setError(problem);
    if (problem) return;

    setBusy(true);
    try {
      // Loaded only when needed, so the PDF library does not slow down the rest of the portal.
      const [{ renderQuotationPdf }, logo] = await Promise.all([import("../../utils/quotationPdf"), loadLogo()]);
      const school = form.schoolName.trim().replace(/[^a-zA-Z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      saveBlob(renderQuotationPdf(form, logo), `Quotation-${school || "School"}-${form.date}.pdf`);
    } catch {
      setError("The PDF could not be made. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <PortalLayout items={adminNavItems}>
      <PageHeader title="Quotation" description="Make an estimate for a school and download it as a PDF. Nothing here is saved or sent." />

      <form onSubmit={onSubmit} noValidate className="space-y-4">
        <Step number={1} title="School details" hint="Who the quotation is for.">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="School name" value={form.schoolName} onChange={(v) => update("schoolName", v)} />
            <Field label="Contact person (optional)" value={form.contactName} onChange={(v) => update("contactName", v)} />
            <Field label="Phone (optional)" type="tel" value={form.contactPhone} onChange={(v) => update("contactPhone", v)} />
            <Field label="Email (optional)" type="email" value={form.contactEmail} onChange={(v) => update("contactEmail", v)} />
            <div className="md:col-span-2">
              <Field label="Address (optional)" value={form.address} onChange={(v) => update("address", v)} />
            </div>
          </div>
        </Step>

        <Step number={2} title="Codes, plan and discounts" hint="One code for each student.">
          <div className="grid gap-4 md:grid-cols-2">
            <Field
              label="Number of codes"
              type="number"
              value={form.codes}
              onChange={(v) => update("codes", v)}
              inputProps={{ min: 1, step: 1, inputMode: "numeric" }}
            />
            <label htmlFor="quotation-plan" className="block min-w-0">
              <span className="cx-label">Plan length</span>
              <Select
                id="quotation-plan"
                value={form.plan}
                onChange={(e) => update("plan", e.target.value as PlanDuration)}
                className="cx-input mt-1 w-full"
              >
                {quotationPlans.map((plan) => (
                  <option key={plan} value={plan}>
                    {PLAN_LABEL[plan]}
                  </option>
                ))}
              </Select>
            </label>
            {form.plan === "CUSTOM" && (
              <Field
                label="Number of months"
                type="number"
                value={form.customMonths}
                onChange={(v) => update("customMonths", v)}
                inputProps={{ min: 1, max: 60, step: 1, inputMode: "numeric" }}
              />
            )}
            <Field
              label="Amount per code per month (₹)"
              type="number"
              value={form.amountPerCode}
              onChange={(v) => update("amountPerCode", v)}
              inputProps={{ min: 0, step: "0.01", inputMode: "decimal" }}
            />
          </div>

          <div className="mt-5">
            <h3 className="text-sm font-semibold text-cx-heading">Discounts (optional)</h3>
            <p className="mb-3 text-xs text-cx-muted">Add as many as you need, or none. Each one is printed by name on the PDF.</p>
            {form.discounts.length > 0 && (
              <div className="mb-3 space-y-2.5">
                {form.discounts.map((item, index) => (
                  <div key={item.id} className="grid grid-cols-[1fr_5.5rem_auto] items-end gap-2 rounded-xl border border-cx-border bg-cx-surface p-3">
                    <label htmlFor={`quotation-discount-${item.id}`} className="block min-w-0">
                      <span className="cx-label">Discount {index + 1}</span>
                      <Select
                        id={`quotation-discount-${item.id}`}
                        value={item.choice}
                        onChange={(e) => chooseDiscount(item.id, e.target.value)}
                        className="cx-input mt-1 w-full"
                      >
                        <option value="" disabled>
                          Choose a discount
                        </option>
                        {DISCOUNT_OPTIONS.map((option) => (
                          <option
                            key={option.name}
                            value={option.name}
                            disabled={form.discounts.some((other) => other.id !== item.id && other.choice === option.name)}
                          >
                            {option.name}
                          </option>
                        ))}
                        <option value={OTHER_DISCOUNT}>Other (type a name)</option>
                      </Select>
                    </label>
                    <Field
                      label="%"
                      type="number"
                      value={item.percent}
                      onChange={(v) => updateDiscount(item.id, { percent: v })}
                      inputProps={{
                        min: 0,
                        max: 100,
                        step: "0.01",
                        inputMode: "decimal",
                        "aria-label": `Percentage for ${discountName(item) || `discount ${index + 1}`}`,
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => update("discounts", form.discounts.filter((other) => other.id !== item.id))}
                      aria-label={`Remove discount ${index + 1}`}
                      className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-cx-muted transition-colors hover:bg-red-50 hover:text-red-700"
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                    {item.choice === OTHER_DISCOUNT && (
                      <div className="col-span-full">
                        <Field
                          label="Discount name"
                          value={item.customName}
                          onChange={(v) => updateDiscount(item.id, { customName: v })}
                          inputProps={{ maxLength: 60 }}
                        />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            <button type="button" onClick={addDiscount} className="cx-btn-secondary w-full sm:w-auto">
              <Plus size={16} aria-hidden="true" />
              Add discount
            </button>
          </div>

          <div className="mt-4 rounded-xl border border-cx-accent/20 bg-cx-tint/60 p-3.5">
            <div className="space-y-1 border-b border-cx-accent/15 pb-3 text-sm">
              <Line
                label={`${amounts.codes.toLocaleString("en-IN")} code${amounts.codes === 1 ? "" : "s"} × ${formatInr(amounts.rate)} × ${monthsText(amounts.months)}`}
                value={formatInr(amounts.gross)}
              />
              {amounts.discounts.map((item, index) => (
                <Line key={index} label={`${item.name} (${item.percent}%)`} value={`− ${formatInr(item.amount)}`} />
              ))}
              {amounts.discounts.length > 1 && (
                <Line label={`Total discount (${amounts.discountPercent}%)`} value={`− ${formatInr(amounts.discount)}`} />
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-sm font-semibold text-cx-heading">Estimated total</span>
              <span className="text-lg font-bold text-cx-heading">{formatInr(amounts.total)}</span>
            </div>
            {amounts.discount > 0 && amounts.effectiveRate > 0 && (
              <p className="mt-1 text-xs text-cx-muted">About {formatInr(amounts.effectiveRate)} per code per month after discounts.</p>
            )}
          </div>
        </Step>

        <Step number={3} title="Quotation details" hint="These are printed on the PDF.">
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Quotation number" value={form.number} onChange={(v) => update("number", v)} />
            <Field label="Quotation date" type="date" value={form.date} onChange={(v) => update("date", v)} />
          </div>
          <label className="mt-4 block min-w-0">
            <span className="cx-label">Notes for the school (optional)</span>
            <textarea
              rows={3}
              maxLength={1000}
              value={form.notes}
              onChange={(e) => update("notes", e.target.value)}
              className="cx-input mt-1 w-full"
            />
          </label>
          <label className="mt-4 flex min-h-11 items-center gap-2.5 text-sm font-semibold text-cx-heading">
            <input type="checkbox" checked={form.schoolDocument} onChange={(e) => update("schoolDocument", e.target.checked)} />
            Add the CensorX for Schools document
          </label>

          {error && <p role="alert" className="cx-alert-error mt-4">{error}</p>}

          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            <button type="submit" disabled={busy} className="cx-btn-primary w-full sm:w-auto">
              <Download size={16} aria-hidden="true" />
              {busy ? "Preparing..." : "Download PDF"}
            </button>
            <button
              type="button"
              onClick={() => {
                setForm(newQuotation());
                setError(null);
              }}
              className="cx-btn-secondary w-full sm:w-auto"
            >
              Clear form
            </button>
          </div>
        </Step>
      </form>
    </PortalLayout>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-cx-muted">{label}</span>
      <span className="font-medium text-cx-heading">{value}</span>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  type = "text",
  inputProps,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
  inputProps?: InputHTMLAttributes<HTMLInputElement>;
}) {
  return (
    <label className="block min-w-0">
      <span className="cx-label">{label}</span>
      <input {...inputProps} type={type} value={value} onChange={(e) => onChange(e.target.value)} className="cx-input mt-1 w-full" />
    </label>
  );
}
