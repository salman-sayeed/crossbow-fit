import { useEffect, useState } from "preact/hooks";
import { formatMoney } from "@crossbow/core/utils/money";
import { type CartLine, onCartChange, readCart, setQty } from "./cart.ts";

export default function CartView() {
  const [lines, setLines] = useState<CartLine[] | null>(null);
  useEffect(() => {
    const load = () => setLines(readCart());
    load();
    return onCartChange(load);
  }, []);

  if (lines === null) return <p>Loading cart…</p>;
  if (lines.length === 0) return <p>Your cart is empty.</p>;

  const currency = lines[0]!.currency;
  const subtotal = lines.reduce((s, l) => s + l.unitPrice * l.qty, 0);

  return (
    <div>
      <ul>
        {lines.map((l) => (
          <li key={l.sku}>
            <a href={`/product/${l.slug}`}>{l.name}</a> {[l.size, l.color].filter(Boolean).join(" / ")} —{" "}
            {formatMoney(l.unitPrice, l.currency)} ×{" "}
            <button type="button" onClick={() => setQty(l.sku, l.qty - 1)} aria-label="Less">−</button> {l.qty}{" "}
            <button type="button" onClick={() => setQty(l.sku, l.qty + 1)} aria-label="More">+</button>{" "}
            <button type="button" onClick={() => setQty(l.sku, 0)}>Remove</button>
          </li>
        ))}
      </ul>
      <p>Subtotal: {formatMoney(subtotal, currency)} (delivery added at checkout)</p>
      <p><a href="/checkout">Checkout</a></p>
    </div>
  );
}
