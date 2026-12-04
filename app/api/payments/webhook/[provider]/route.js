/** @format */

import crypto from "crypto";
import { NextResponse } from "next/server";
import {
  applyPaymentSettlement,
  safeTimingEqual,
} from "@/app/lib/paymentGateways";

function verifyStripeSignature(rawBody, sigHeader, secret) {
  if (!sigHeader || !secret) return false;
  const parts = Object.fromEntries(
    sigHeader.split(",").map((kv) => {
      const [k, v] = kv.split("=");
      return [k?.trim(), v?.trim()];
    })
  );
  if (!parts.t || !parts.v1) return false;
  const signedPayload = `${parts.t}.${rawBody}`;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(signedPayload)
    .digest("hex");
  return safeTimingEqual(parts.v1, expected);
}

function verifyProviderAuth(req, provider, rawBody) {
  const { searchParams } = new URL(req.url);
  const queryToken = searchParams.get("token") || "";

  if (provider === "mpesa") {
    const secret = process.env.MPESA_CALLBACK_SECRET || "";
    if (!secret) return true;
    return safeTimingEqual(queryToken, secret);
  }

  if (provider === "stripe") {
    const secret = process.env.STRIPE_WEBHOOK_SECRET || "";
    if (!secret) return false;
    return verifyStripeSignature(
      rawBody,
      req.headers.get("stripe-signature") || "",
      secret
    );
  }

  if (provider === "paystack") {
    const secret = process.env.PAYSTACK_SECRET_KEY || "";
    if (!secret) return false;
    const headerSig = req.headers.get("x-paystack-signature") || "";
    const expected = crypto
      .createHmac("sha512", secret)
      .update(rawBody)
      .digest("hex");
    return safeTimingEqual(headerSig, expected);
  }

  return false;
}

export async function POST(req, context) {
  try {
    const provider = String(context?.params?.provider || "").toLowerCase();
    if (!["mpesa", "stripe", "paystack"].includes(provider)) {
      return NextResponse.json(
        { success: false, msg: "Unknown payment provider." },
        { status: 404 }
      );
    }

    const rawBody = await req.text();
    if (!verifyProviderAuth(req, provider, rawBody)) {
      return NextResponse.json(
        { success: false, msg: "Invalid webhook signature or token." },
        { status: 401 }
      );
    }

    const payload = rawBody ? JSON.parse(rawBody) : {};

    if (provider === "mpesa") {
      const cb = payload?.Body?.stkCallback;
      if (!cb) {
        return NextResponse.json(
          { success: false, msg: "Invalid Safaricom callback payload." },
          { status: 400 }
        );
      }

      const checkoutRequestId = cb.CheckoutRequestID || "";
      const resultCode = Number(cb.ResultCode);

      if (resultCode === 0) {
        const items = cb.CallbackMetadata?.Item || [];
        const receiptItem = items.find((i) => i.Name === "MpesaReceiptNumber");
        const receipt = String(
          receiptItem?.Value || checkoutRequestId || ""
        );
        await applyPaymentSettlement({
          checkoutRequestId,
          status: "paid",
          externalTransactionId: receipt,
          providerLabel: "M-Pesa",
          autoApprove: true,
        });
      } else {
        await applyPaymentSettlement({
          checkoutRequestId,
          status: "failed",
          failureReason:
            cb.ResultDesc || "M-Pesa prompt was cancelled or timed out.",
          providerLabel: "M-Pesa",
          autoApprove: false,
        });
      }

      return NextResponse.json({
        ResultCode: 0,
        ResultDesc: "Accepted",
      });
    }

    if (provider === "stripe") {
      const eventType = payload?.type || "";
      const session = payload?.data?.object || {};
      if (eventType === "checkout.session.completed") {
        await applyPaymentSettlement({
          paymentId: session?.metadata?.paymentId || "",
          bookingId: session?.metadata?.bookingId || "",
          checkoutRequestId: session?.id || "",
          reference: session?.client_reference_id || session?.metadata?.reference || "",
          status: "paid",
          externalTransactionId: String(session?.payment_intent || session?.id || ""),
          providerLabel: "Stripe Card",
          autoApprove: true,
        });
      } else if (eventType === "checkout.session.expired" || eventType === "payment_intent.payment_failed") {
        await applyPaymentSettlement({
          paymentId: session?.metadata?.paymentId || "",
          checkoutRequestId: session?.id || "",
          status: "failed",
          failureReason: "Card checkout expired or was declined.",
          providerLabel: "Stripe Card",
          autoApprove: false,
        });
      }
      return NextResponse.json({ received: true });
    }

    if (provider === "paystack") {
      const eventType = payload?.event || "";
      const data = payload?.data || {};
      if (eventType === "charge.success") {
        await applyPaymentSettlement({
          paymentId: data?.metadata?.paymentId || "",
          bookingId: data?.metadata?.bookingId || "",
          checkoutRequestId: data?.reference || "",
          reference: data?.metadata?.reference || "",
          status: "paid",
          externalTransactionId: String(data?.id || data?.reference || ""),
          providerLabel: "Paystack Card",
          autoApprove: true,
        });
      } else if (eventType === "charge.failed") {
        await applyPaymentSettlement({
          paymentId: data?.metadata?.paymentId || "",
          checkoutRequestId: data?.reference || "",
          status: "failed",
          failureReason: data?.gateway_response || "Card payment declined.",
          providerLabel: "Paystack Card",
          autoApprove: false,
        });
      }
      return NextResponse.json({ received: true });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Payment webhook error:", error);
    return NextResponse.json(
      { success: false, msg: "Failed processing webhook." },
      { status: 500 }
    );
  }
}
