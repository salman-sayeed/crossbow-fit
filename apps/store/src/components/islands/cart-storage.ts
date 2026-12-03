// Where the cart lives. Shared by the cart islands and the header cart count
// (which must stay tiny, so this file imports nothing).
export const CART_KEY = "cbf_cart_v1";
/** Fired on window whenever this tab changes the cart. */
export const CART_EVENT = "cart:updated";
/** Fired on window to open the side cart. */
export const CART_OPEN_EVENT = "cart:open";
