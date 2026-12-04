/** @format */

import connectDB from "@/app/lib/mongodb";
import { getStore } from "@/app/lib/store";
import Payment from "@/app/models/payment";
import {
  applyPaymentSettlement,
  queryMpesaStkStatus,
} from "@/app/lib/paymentGateways";

export const dynamic = "force-dynamic";

function sanitizePaymentSnapshot(p) {
  if (!p) return null;
  return {
    _id: p._id,
    bookingId: p.bookingId,
    status: p.status,
    hostApproved: Boolean(p.hostApproved),
    method: p.method,
    reference: p.reference,
    externalTransactionId: p.externalTransactionId || "",
    failureReason: p.failureReason || "",
    chargedCurrency: p.chargedCurrency || "USD",
    chargedAmount: p.chargedAmount || p.amount,
  };
}

async function readPaymentSnapshot(paymentId, bookingId) {
  const connected = await connectDB();
  let payment = null;

  if (!connected) {
    const store = getStore();
    payment = store.payments.find(
      (p) =>
        (paymentId && p._id === paymentId) ||
        (bookingId && p.bookingId === bookingId)
    );
  } else {
    payment = paymentId
      ? await Payment.findById(paymentId)
      : await Payment.findOne({ bookingId: String(bookingId) });
  }

  return payment;
}

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const paymentId = searchParams.get("paymentId");
  const bookingId = searchParams.get("bookingId");

  if (!paymentId && !bookingId) {
    return new Response("paymentId or bookingId is required", { status: 400 });
  }

  const encoder = new TextEncoder();
  let timer = null;
  let closed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const sendEvent = (event, data) => {
        if (closed) return;
        controller.enqueue(
          encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        );
      };

      const checkAndPush = async (tick) => {
        if (closed) return;
        try {
          let payment = await readPaymentSnapshot(paymentId, bookingId);
          if (!payment) {
            sendEvent("error", { msg: "Payment not found" });
            closed = true;
            controller.close();
            return;
          }

          if (
            payment.status === "pending" &&
            payment.gatewayMode === "live" &&
            payment.method === "mpesa" &&
            payment.checkoutRequestId &&
            tick > 0 &&
            tick % 5 === 0
          ) {
            try {
              const stk = await queryMpesaStkStatus(payment.checkoutRequestId);
              if (stk?.state === "confirmed") {
                const settled = await applyPaymentSettlement({
                  paymentId: String(payment._id),
                  status: "paid",
                  externalTransactionId: stk.externalTransactionId,
                  providerLabel: "M-Pesa",
                  autoApprove: true,
                });
                payment = settled.payment || payment;
              } else if (stk?.state === "failed") {
                const settled = await applyPaymentSettlement({
                  paymentId: String(payment._id),
                  status: "failed",
                  failureReason: stk.message,
                  providerLabel: "M-Pesa",
                  autoApprove: false,
                });
                payment = settled.payment || payment;
              }
            } catch {
              // Keep waiting on webhook callback
            }
          }

          sendEvent("status", {
            status: payment.status,
            hostApproved: Boolean(payment.hostApproved),
            payment: sanitizePaymentSnapshot(payment),
          });

          if (
            payment.status === "paid" ||
            payment.status === "failed" ||
            payment.status === "refunded" ||
            tick >= 60
          ) {
            closed = true;
            if (timer) clearInterval(timer);
            controller.close();
          }
        } catch {
          // Ignore transient read error during stream
        }
      };

      let tick = 0;
      await checkAndPush(tick);
      if (!closed) {
        timer = setInterval(async () => {
          tick += 1;
          await checkAndPush(tick);
        }, 2000);
      }
    },
    cancel() {
      closed = true;
      if (timer) clearInterval(timer);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
