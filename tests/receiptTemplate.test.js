import { describe, it, expect } from "vitest";
import {
  RECEIPT_KINDS,
  formatMoneyCents,
  receiptHeading,
  buildReceiptSubject,
  buildReceiptHtml,
} from "@/lib/receiptTemplate";

describe("formatMoneyCents", () => {
  it("formats cents to USD dollars", () => {
    expect(formatMoneyCents(0)).toBe("$0.00");
    expect(formatMoneyCents(50)).toBe("$0.50");
    expect(formatMoneyCents(100000)).toBe("$1,000.00");
    expect(formatMoneyCents(123456)).toBe("$1,234.56");
  });
  it("coerces bad input to $0.00", () => {
    expect(formatMoneyCents(null)).toBe("$0.00");
    expect(formatMoneyCents("abc")).toBe("$0.00");
  });
});

describe("receiptHeading", () => {
  it("is 'Refund Issued' for refunds, else 'Payment Received'", () => {
    expect(receiptHeading(RECEIPT_KINDS.REFUND)).toBe("Refund Issued");
    expect(receiptHeading(RECEIPT_KINDS.DEPOSIT)).toBe("Payment Received");
    expect(receiptHeading(RECEIPT_KINDS.BALANCE)).toBe("Payment Received");
    expect(receiptHeading(RECEIPT_KINDS.FULL)).toBe("Payment Received");
  });
});

describe("buildReceiptSubject (spec §11 — dynamic business name, never hardcoded)", () => {
  it("formats 'Your {Business} Receipt #{num}'", () => {
    expect(buildReceiptSubject({ businessName: "Acme Media", receiptNumber: "1303-8771", kind: "full" }))
      .toBe("Your Acme Media Receipt #1303-8771");
  });
  it("uses a distinct subject for refunds", () => {
    expect(buildReceiptSubject({ businessName: "Acme Media", receiptNumber: "R-1", kind: RECEIPT_KINDS.REFUND }))
      .toBe("Your Acme Media Refund Confirmation #R-1");
  });
  it("degrades gracefully without a business name or number", () => {
    expect(buildReceiptSubject({})).toBe("Your Receipt");
  });
  it("never leaks a hardcoded tenant name — reflects whatever is passed", () => {
    expect(buildReceiptSubject({ businessName: "Different Studio", receiptNumber: "9" }))
      .toBe("Your Different Studio Receipt #9");
  });
});

describe("buildReceiptHtml", () => {
  const base = {
    kind: RECEIPT_KINDS.DEPOSIT,
    businessName: "Acme Media",
    receiptNumber: "1303-8771",
    bookingReference: "bk_123",
    customerName: "Jane Agent",
    propertyAddress: "123 Main St, Unit 4, San Diego, CA 92101",
    lineItems: [
      { label: "Signature Package", amountCents: 90000 },
      { label: "Twilight add-on", amountCents: 10000 },
    ],
    subtotalCents: 100000,
    discountCents: 25000,
    taxCents: 0,
    feeCents: 0,
    orderTotalCents: 75000,
    amountPaidCents: 37500,
    outstandingCents: 37500,
    paymentDateISO: "2026-12-20T10:00:00Z",
    paymentMethodBrand: "Visa",
    paymentMethodLast4: "4242",
    pdfUrl: "https://example.com/r.pdf",
    supportEmail: "hello@acme.test",
    supportPhone: "(555) 123-4567",
    primaryColor: "#aa0000",
    promoCode: "WELCOME250",
  };

  it("renders the full deposit receipt with branding + outstanding balance", () => {
    const html = buildReceiptHtml(base);
    expect(html).toContain("Payment Received");
    expect(html).toContain("Acme Media");
    expect(html).toContain("123 Main St, Unit 4, San Diego, CA 92101");
    expect(html).toContain("Signature Package");
    expect(html).toContain("$1,000.00"); // subtotal
    expect(html).toContain("Discount (WELCOME250)");
    expect(html).toContain("$375.00"); // amount paid + outstanding
    expect(html).toContain("Outstanding balance");
    expect(html).toContain("Download PDF receipt");
    expect(html).toContain("hello@acme.test");
    expect(html).toContain("#aa0000"); // dynamic primary color
  });

  it("shows 'Paid in full' and no outstanding row when nothing is owed", () => {
    const html = buildReceiptHtml({ ...base, kind: RECEIPT_KINDS.FULL, amountPaidCents: 75000, outstandingCents: 0 });
    expect(html).toContain("Paid in full");
    expect(html).not.toContain("Outstanding balance");
  });

  it("renders a refund receipt distinctly", () => {
    const html = buildReceiptHtml({ ...base, kind: RECEIPT_KINDS.REFUND, amountPaidCents: 37500, outstandingCents: 0 });
    expect(html).toContain("Refund Issued");
    expect(html).toContain("Amount refunded");
    expect(html).not.toContain("Paid in full");
  });

  it("escapes HTML in customer-controlled fields (no injection)", () => {
    const html = buildReceiptHtml({ ...base, customerName: "<script>x</script>", propertyAddress: "a & b <b>" });
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("a &amp; b");
  });

  it("omits the PDF button and support contact when not provided", () => {
    const html = buildReceiptHtml({ ...base, pdfUrl: "", supportEmail: "", supportPhone: "" });
    expect(html).not.toContain("Download PDF receipt");
    expect(html).not.toContain("mailto:");
  });

  it("greets 'there' when no customer name", () => {
    const html = buildReceiptHtml({ ...base, customerName: "" });
    expect(html).toContain("Hi there,");
  });
});
