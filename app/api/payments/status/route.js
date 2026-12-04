/** @format */

import connectDB from "@/app/lib/mongodb";
import { getStore } from "@/app/lib/store";
import Payment from "@/app/models/payment";
import {
  applyPaymentSettlement,
  getGatewayStatusSummary,
  queryMpesaStkStatus,
} from "@/app/lib/paymentGateways";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

function sanitizePaymentStatus(p) {
  if (!p) return null;
  return {
    _id: p._id,
    bookingId: p.bookingId,
    status: p.status,
    hostApproved: Boolean(p.hostApproved),
    method: p.method,
    gatewayMode: p.gatewayMode,
    gatewayStatus: p.gatewayStatus,
    reference: p.reference,
    externalTransactionId: p.externalTransactionId || "",
    failureReason: p.failureReason || "",
    amount: p.amount,
    chargedCurrency: p.chargedCurrency || "USD",
    chargedAmount: p.chargedAmount || p.amount,
    exchangeRate: p.exchangeRate || 1,
  };
}

export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const paymentId = searchParams.get("paymentId");
    const bookingId = searchParams.get("bookingId");
    const includeGateways = searchParams.get("gateways") === "true";

    if (includeGateways && !paymentId && !bookingId) {
      return NextResponse.json({
        success: true,
        gateways: getGatewayStatusSummary(),
      });
    }

    if (!paymentId && !bookingId) {
      return NextResponse.json(
        { success: false, msg: "paymentId or bookingId is required." },
        { status: 400 }
      );
    }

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

    if (!payment) {
      return NextResponse.json(
        { success: false, msg: "Payment not found." },
        { status: 404 }
      );
    }

    // Active provider inquiry fallback when awaiting live M-Pesa confirmation
    if (
      payment.status === "pending" &&
      payment.gatewayMode === "live" &&
      payment.method === "mpesa" &&
      payment.checkoutRequestId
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
      } catch (err) {
        console.warn("Active gateway status check skipped:", err?.message);
      }
    }

    return NextResponse.json({
      success: true,
      payment: sanitizePaymentStatus(payment),
      ...(includeGateways ? { gateways: getGatewayStatusSummary() } : {}),
    });
  } catch (error) {
    console.error("Payment status error:", error);
    return NextResponse.json(
      { success: false, msg: "Unable to query payment status." },
      { status: 500 }
    );
  }
}
