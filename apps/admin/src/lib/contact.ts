import type { Admin, AdminOrder, OrderSummary } from "@crossbow/core/db/admin";
import { can } from "@crossbow/core/permissions";
import { maskPhone } from "@crossbow/core/utils/phone";

// Staff without orders.view_contact see masked phone numbers and no email.
// The address stays visible (needed to pack and ship).

export function orderForViewer(order: AdminOrder, viewer: Admin): AdminOrder {
  if (can(viewer, "orders.view_contact")) return order;
  return {
    ...order,
    customer: {
      ...order.customer,
      phone: maskPhone(order.customer.phone),
      altPhone: order.customer.altPhone ? maskPhone(order.customer.altPhone) : null,
      email: null,
    },
    payment: { ...order.payment, senderNumber: order.payment.senderNumber ? maskPhone(order.payment.senderNumber) : null },
  };
}

export function summaryForViewer(order: OrderSummary, viewer: Admin): OrderSummary {
  return can(viewer, "orders.view_contact") ? order : { ...order, customerPhone: maskPhone(order.customerPhone) };
}
