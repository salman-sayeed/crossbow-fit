import { useEffect, useState } from "preact/hooks";
import type { DeliveryZone, PaymentMethod } from "@crossbow/core/constants";
import { calcDeliveryCharge, calcSubtotal, calcTotal, formatMoney } from "@crossbow/core/utils/money";
import { type CartLine, clearCart, readCart } from "./cart.ts";

interface Props {
  currency: string;
  deliveryCharge: { insideDhaka: number; outsideDhaka: number };
  paymentNumbers: { bkash: string; nagad: string };
}

/** Unstyled placeholder form. Field layout and design come later. */
export default function CheckoutForm({ currency, deliveryCharge, paymentNumbers }: Props) {
  const [lines, setLines] = useState<CartLine[] | null>(null);
  const [zone, setZone] = useState<DeliveryZone>("inside_dhaka");
  const [method, setMethod] = useState<PaymentMethod>("cod");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => setLines(readCart()), []);

  if (lines === null) return <p>Loading…</p>;
  if (lines.length === 0) return <p>Your cart is empty. <a href="/">Continue shopping</a></p>;

  // Estimate only; the server calculates the real total.
  const subtotal = calcSubtotal(lines);
  const delivery = calcDeliveryCharge(zone, deliveryCharge);
  const total = calcTotal({ subtotal, deliveryCharge: delivery });
  const methods: PaymentMethod[] = ["cod", ...(paymentNumbers.bkash ? ["bkash" as const] : []), ...(paymentNumbers.nagad ? ["nagad" as const] : [])];

  const onSubmit = async (e: Event) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget as HTMLFormElement);
    const s = (k: string) => String(f.get(k) ?? "").trim();
    const opt = (k: string) => s(k) || undefined;
    const body = {
      customer: { name: s("name"), phone: s("phone"), altPhone: opt("altPhone"), email: opt("email") },
      address: { zone, district: s("district"), area: s("area"), full: s("full"), note: opt("note") },
      items: lines.map((l) => ({ sku: l.sku, qty: l.qty })),
      payment:
        method === "cod"
          ? { method }
          : { method, senderNumber: s("senderNumber"), trxId: s("trxId"), amountPaid: Number(s("amountPaid")) },
    };
    setBusy(true);
    setFields({});
    setMessage("");
    try {
      const res = await fetch("/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as { ok: boolean; orderNo?: string; message?: string; fields?: Record<string, string> };
      if (data.ok) {
        clearCart();
        location.href = `/order/success?no=${encodeURIComponent(data.orderNo ?? "")}`;
        return;
      }
      setFields(data.fields ?? {});
      setMessage(data.message ?? "Something went wrong.");
    } catch {
      setMessage("Network problem. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const err = (k: string) => (fields[k] ? <small role="alert"> {fields[k]}</small> : null);

  return (
    <form onSubmit={onSubmit} noValidate>
      <fieldset>
        <legend>Your details</legend>
        <p><label>Name <input name="name" required autoComplete="name" /></label>{err("customer.name")}</p>
        <p><label>Mobile <input name="phone" required inputMode="tel" autoComplete="tel" placeholder="01XXXXXXXXX" /></label>{err("customer.phone")}</p>
        <p><label>Other mobile (optional) <input name="altPhone" inputMode="tel" /></label>{err("customer.altPhone")}</p>
        <p><label>Email (optional) <input name="email" type="email" autoComplete="email" /></label>{err("customer.email")}</p>
      </fieldset>

      <fieldset>
        <legend>Delivery</legend>
        <p>
          <label><input type="radio" name="zone" checked={zone === "inside_dhaka"} onChange={() => setZone("inside_dhaka")} /> Inside Dhaka ({formatMoney(deliveryCharge.insideDhaka, currency)})</label>{" "}
          <label><input type="radio" name="zone" checked={zone === "outside_dhaka"} onChange={() => setZone("outside_dhaka")} /> Outside Dhaka ({formatMoney(deliveryCharge.outsideDhaka, currency)})</label>
        </p>
        <p><label>District <input name="district" required /></label>{err("address.district")}</p>
        <p><label>Area / Thana <input name="area" required /></label>{err("address.area")}</p>
        <p><label>Full address <textarea name="full" required rows={2} /></label>{err("address.full")}</p>
        <p><label>Note (optional) <input name="note" /></label>{err("address.note")}</p>
      </fieldset>

      <fieldset>
        <legend>Payment</legend>
        <p>
          {methods.map((m) => (
            <label key={m}>
              <input type="radio" name="method" checked={method === m} onChange={() => setMethod(m)} />{" "}
              {m === "cod" ? "Cash on delivery" : m === "bkash" ? "bKash" : "Nagad"}{" "}
            </label>
          ))}
        </p>
        {method !== "cod" && (
          <div>
            <p>Send full or part of the total to <strong>{paymentNumbers[method]}</strong> ({method === "bkash" ? "bKash" : "Nagad"}, Send Money), then enter the details. The rest is paid on delivery.</p>
            <p><label>Your {method === "bkash" ? "bKash" : "Nagad"} number <input name="senderNumber" inputMode="tel" required /></label>{err("payment.senderNumber")}</p>
            <p><label>Transaction ID (TrxID) <input name="trxId" required /></label>{err("payment.trxId")}</p>
            <p><label>Amount sent <input name="amountPaid" type="number" min={1} max={total} step={1} inputMode="numeric" required /></label>{err("payment.amountPaid")}</p>
          </div>
        )}
      </fieldset>

      <p>
        Subtotal {formatMoney(subtotal, currency)} + delivery {formatMoney(delivery, currency)} = <strong>{formatMoney(total, currency)}</strong>
        <br /><small>Final amount is confirmed by our team on the phone.</small>
      </p>
      {message && <p role="alert">{message}</p>}
      <button type="submit" disabled={busy}>{busy ? "Placing order…" : "Place order"}</button>
    </form>
  );
}
