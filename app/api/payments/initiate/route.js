/** @format */

import connectDB from "@/app/lib/mongodb";
import { getStore } from "@/app/lib/store";
import Payment from "@/app/models/payment";
import Booking from "@/app/models/bookedDates";
import {
  applyPaymentSettlement,
  convertUsdToKes,
  getGatewayStatusSummary,
  getUsdToKesRate,
  initiateCardPayment,
  initiateMpesaStkPush,
  isMpesaConfigured,
  normalizeKenyanPhone,
  resolvePublicBaseUrl,
} from "@/app/lib/paymentGateways";
import { getRequestSessionUser, isHostOrAdmin } from "@/app/lib/serverAuth";
import { NextResponse } from "next/server";

export async function POST(req) {
  try {
    const sessionUser = await getRequestSessionUser(req);
    if (!sessionUser) {
      return NextResponse.json(
        { success: false, msg: "Authentication required to initiate payment." },
        { status: 401 }
      );
    }

    const {
      paymentId,
      bookingId,
      method = "mpesa",
      phoneNumber = "",
      cardNumber = "",
      cardExpiry = "",
      cardCvc = "",
    } = await req.json();

    if (!paymentId && !bookingId) {
      return NextResponse.json(
        { success: false, msg: "Booking or payment identifier is required." },
        { status: 400 }
      );
    }

    if (!["mpesa", "card"].includes(method)) {
      return NextResponse.json(
        {
          success: false,
          msg: "Only M-Pesa and Card payments are currently enabled.",
        },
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
        ? await Payment.findById(String(paymentId))
        : await Payment.findOne({ bookingId: String(bookingId) });
    }

    if (!payment) {
      return NextResponse.json(
        { success: false, msg: "Payment record not found." },
        { status: 404 }
      );
    }

    if (
      !isHostOrAdmin(sessionUser) &&
      (payment.guestEmail || "").toLowerCase() !== sessionUser.email
    ) {
      return NextResponse.json(
        { success: false, msg: "You are not authorized to pay this booking." },
        { status: 403 }
      );
    }

    const baseUrl = resolvePublicBaseUrl(req);
    const gateways = getGatewayStatusSummary();
    const exchangeRate = getUsdToKesRate();
    const usdAmount = Number(payment.amount) || 0;
    const kesAmount = convertUsdToKes(usdAmount, exchangeRate);
    const formattedKes = `KSh ${kesAmount.toLocaleString()}`;

    if (method === "card") {
      const cardResult = await initiateCardPayment({
        amountUsd: usdAmount,
        amountKes: kesAmount,
        paymentId: String(payment._id),
        bookingId: String(payment.bookingId),
        reference: payment.reference,
        customerEmail: payment.guestEmail || sessionUser.email,
        roomName: payment.roomName,
        baseUrl,
        cardNumber,
        expiry: cardExpiry,
        cvc: cardCvc,
      });

      const isLiveRedirect = cardResult.gatewayMode === "live" && cardResult.checkoutUrl;
      const updateFields = {
        method: "card",
        provider: cardResult.provider,
        gatewayMode: cardResult.gatewayMode,
        gatewayStatus: isLiveRedirect ? "awaiting_customer" : "confirmed",
        checkoutRequestId: cardResult.checkoutRequestId,
        currency: "USD",
        chargedCurrency: cardResult.provider === "paystack" ? "KES" : "USD",
        chargedAmount: cardResult.provider === "paystack" ? kesAmount : usdAmount,
        exchangeRate: cardResult.provider === "paystack" ? exchangeRate : 1,
        ...(cardResult.last4 ? { last4: cardResult.last4 } : {}),
        status: isLiveRedirect ? "pending" : "paid",
        hostApproved: false,
        failureReason: "",
      };

      if (!connected) {
        const store = getStore();
        store.payments = store.payments.map((p) =>
          p._id === payment._id ? { ...p, ...updateFields } : p
        );
        store.bookings = store.bookings.map((b) =>
          b._id === payment.bookingId
            ? {
                ...b,
                paymentMethod: "card",
                paymentStatus: updateFields.status,
                hostApproved: false,
              }
            : b
        );
        payment = store.payments.find((p) => p._id === payment._id);
      } else {
        payment = await Payment.findByIdAndUpdate(payment._id, updateFields, {
          new: true,
        });
        if (payment?.bookingId) {
          await Booking.findByIdAndUpdate(payment.bookingId, {
            paymentMethod: "card",
            paymentStatus: updateFields.status,
            hostApproved: false,
          });
        }
      }

      return NextResponse.json({
        success: true,
        gatewayMode: cardResult.gatewayMode,
        provider: cardResult.provider,
        checkoutRequestId: cardResult.checkoutRequestId,
        checkoutUrl: cardResult.checkoutUrl || "",
        chargedCurrency: updateFields.chargedCurrency,
        chargedAmount: updateFields.chargedAmount,
        exchangeRate: updateFields.exchangeRate,
        instructions: cardResult.customerMessage,
        gateways,
        payment,
      });
    }

    // M-Pesa STK Push
    const cleanPhone = normalizeKenyanPhone(phoneNumber);
    const last4 = String(phoneNumber || "").replace(/\D/g, "").slice(-4);
    let gatewayMode = "needs_credentials";
    let checkoutRequestId = `TH-MPESA-${Date.now()}`;
    let instructions = "";

    if (isMpesaConfigured()) {
      const result = await initiateMpesaStkPush({
        amount: kesAmount,
        phone: phoneNumber,
        reference: payment.reference,
        description: payment.roomName,
        baseUrl,
      });
      gatewayMode = "live";
      checkoutRequestId = result.checkoutRequestId;
      instructions = `${result.customerMessage} (${formattedKes} for $${usdAmount} USD at 1 USD = ${exchangeRate} KES).`;
    } else {
      instructions = `M-Pesa Daraja keys (MPESA_CONSUMER_KEY, MPESA_CONSUMER_SECRET, MPESA_SHORTCODE, MPESA_PASSKEY) are not configured yet. Reservation saved as pending for ${formattedKes} ($${usdAmount} USD).`;
    }

    const updateFields = {
      method: "mpesa",
      provider: "mpesa_daraja",
      gatewayMode,
      gatewayStatus: "awaiting_customer",
      checkoutRequestId,
      currency: "USD",
      chargedCurrency: "KES",
      chargedAmount: kesAmount,
      exchangeRate,
      payerPhone: cleanPhone || payment.payerPhone || "",
      ...(last4 ? { last4 } : {}),
      status: "pending",
      hostApproved: false,
      failureReason: "",
    };

    if (!connected) {
      const store = getStore();
      store.payments = store.payments.map((p) =>
        p._id === payment._id ? { ...p, ...updateFields } : p
      );
      store.bookings = store.bookings.map((b) =>
        b._id === payment.bookingId
          ? {
              ...b,
              paymentMethod: "mpesa",
              paymentStatus: "pending",
              hostApproved: false,
            }
          : b
      );
      payment = store.payments.find((p) => p._id === payment._id);
    } else {
      payment = await Payment.findByIdAndUpdate(payment._id, updateFields, {
        new: true,
      });
      if (payment?.bookingId) {
        await Booking.findByIdAndUpdate(payment.bookingId, {
          paymentMethod: "mpesa",
          paymentStatus: "pending",
          hostApproved: false,
        });
      }
    }

    if (gatewayMode === "live" && payment?.status === "paid") {
      await applyPaymentSettlement({
        paymentId: String(payment._id),
        status: "paid",
        providerLabel: "M-Pesa",
      });
    }

    return NextResponse.json({
      success: true,
      gatewayMode,
      checkoutRequestId,
      chargedCurrency: "KES",
      chargedAmount: kesAmount,
      exchangeRate,
      instructions,
      gateways,
      payment,
    });
  } catch (error) {
    console.error("Initiate payment error:", error);
    return NextResponse.json(
      {
        success: false,
        msg: error?.message || "Unable to initiate payment request.",
      },
      { status: 400 }
    );
  }
}
