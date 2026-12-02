import { useState } from "preact/hooks";
import { addToCart } from "./cart.ts";

interface Props {
  slug: string;
  name: string;
  price: number;
  currency: string;
  variants: { sku: string; size: string; color: string; inStock: boolean }[];
}

export default function AddToCart({ slug, name, price, currency, variants }: Props) {
  const firstInStock = variants.find((v) => v.inStock)?.sku ?? "";
  const [sku, setSku] = useState(firstInStock);
  const [added, setAdded] = useState(false);

  if (!firstInStock) return <p>Out of stock</p>;

  const add = () => {
    const v = variants.find((x) => x.sku === sku);
    if (!v) return;
    addToCart({ sku, qty: 1, name, slug, size: v.size, color: v.color, unitPrice: price, currency });
    setAdded(true);
  };

  return (
    <div>
      <label>
        Option{" "}
        <select value={sku} onChange={(e) => { setSku(e.currentTarget.value); setAdded(false); }}>
          {variants.map((v) => (
            <option key={v.sku} value={v.sku} disabled={!v.inStock}>
              {[v.size, v.color].filter(Boolean).join(" / ") || v.sku}
              {v.inStock ? "" : " (out of stock)"}
            </option>
          ))}
        </select>
      </label>{" "}
      <button type="button" onClick={add}>Add to cart</button>
      {added && <p>Added. <a href="/cart">View cart</a></p>}
    </div>
  );
}
