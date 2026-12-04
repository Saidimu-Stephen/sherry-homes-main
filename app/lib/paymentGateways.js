/** @format */

import crypto from "crypto";
import connectDB from "@/app/lib/mongodb";
import { getStore } from "@/app/lib/store";
import Payment from "@/app/models/payment";
import Booking from "@/app/models/bookedDates";

export function normalizeKenyanPhone(input) {
  const digits = String(input || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("254") && digits.length === 12) return digits;
  if (digits.startsWith("0") && digits.length === 10) {
    return `254${digits.slice(1)}`;
  }
  if (digits.length === 9 && (digits.startsWith("7") || digits.startsWith("1"))) {
    return `254${digits}`;
  }
  return digits;
}

export function formatMpesaTimestamp(date = new Date()) {
  const eatDate = new Date(date.getTime() + 3 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return (
    eatDate.getUTCFullYear() +
    pad(eatDate.getUTCMonth() + 1) +
    pad(eatDate.getUTCDate()) +
    pad(eatDate.getUTCHours()) +
    pad(eatDate.getUTCMinutes()) +
    pad(eatDate.getUTCSeconds())
  );
}

export function safeTimingEqual(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function resolvePublicBaseUrl(req) {
  const envUrl = (
    process.env.APP_BASE_URL ||
    process.env.NEXTAUTH_URL ||
    ""
  )
    .trim()
    .replace(/\/$/, "");
  if (envUrl) return envUrl;
  try {
    const fwdHost = req.headers?.get?.("x-forwarded-host");
    const fwdProto = req.headers?.get?.("x-forwarded-proto") || "https";
    if (fwdHost) {
      return `${fwdProto}://${fwdHost.split(",")[0].trim()}`;
    }
    const url = new URL(req.url);
    return `${url.protocol}//${url.host}`;
  } catch {
    return "http://localhost:3000";
  }
}

export function isMpesaConfigured() {
  return Boolean(
    process.env.MPESA_CONSUMER_KEY &&
      process.env.MPESA_CONSUMER_SECRET &&
      process.env.MPESA_SHORTCODE &&
      process.env.MPESA_PASSKEY
  );
}

export function getCardProvider() {
  if (process.env.STRIPE_SECRET_KEY) return "stripe";
  if (process.env.PAYSTACK_SECRET_KEY) return "paystack";
  return "test_card";
}

export function isCardConfigured() {
  return Boolean(
    process.env.STRIPE_SECRET_KEY || process.env.PAYSTACK_SECRET_KEY
  );
}

export function getUsdToKesRate() {
  const raw = Number(process.env.USD_TO_KES_RATE);
  if (Number.isFinite(raw) && raw > 0) return raw;
  return 129;
}

export function convertUsdToKes(amountUsd, rate = getUsdToKesRate()) {
  const num = Number(amountUsd);
  if (!Number.isFinite(num) || num <= 0) return 1;
  return Math.max(1, Math.round(num * rate));
}

export function getGatewayStatusSummary() {
  const cardProvider = getCardProvider();
  return {
    usdToKesRate: getUsdToKesRate(),
    mpesa: {
      configured: isMpesaConfigured(),
      env: process.env.MPESA_ENV === "production" ? "production" : "sandbox",
      missingVars: [
        !process.env.MPESA_CONSUMER_KEY && "MPESA_CONSUMER_KEY",
        !process.env.MPESA_CONSUMER_SECRET && "MPESA_CONSUMER_SECRET",
        !process.env.MPESA_SHORTCODE && "MPESA_SHORTCODE",
        !process.env.MPESA_PASSKEY && "MPESA_PASSKEY",
      ].filter(Boolean),
    },
    card: {
      configured: isCardConfigured(),
      provider: cardProvider,
      env:
        cardProvider === "stripe"
          ? process.env.STRIPE_SECRET_KEY?.startsWith("sk_live_")
            ? "production"
            : "sandbox"
          : cardProvider === "paystack"
          ? process.env.PAYSTACK_SECRET_KEY?.startsWith("sk_live_")
            ? "production"
            : "sandbox"
          : process.env.CARD_ENV === "production"
          ? "production"
          : "sandbox",
      missingVars: !isCardConfigured()
        ? ["STRIPE_SECRET_KEY or PAYSTACK_SECRET_KEY"]
        : [],
    },
  };
}

function luhnCheck(digits) {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i]);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function detectCardBrand(digits) {
  if (/^4/.test(digits)) return "Visa";
  if (/^(5[1-5]|2[2-7])/.test(digits)) return "Mastercard";
  if (/^3[47]/.test(digits)) return "Amex";
  return "Card";
}

export function validateCardInput({ cardNumber, expiry, cvc }) {
  const digits = String(cardNumber || "").replace(/\D/g, "");
  if (digits.length < 13 || digits.length > 19 || !luhnCheck(digits)) {
    throw new Error("Enter a valid card number.");
  }

  const expMatch = String(expiry || "")
    .trim()
    .match(/^(\d{1,2})\s*\/\s*(\d{2,4})$/);
  if (!expMatch) {
    throw new Error("Enter card expiry as MM/YY.");
  }
  const expMonth = Number(expMatch[1]);
  let expYear = Number(expMatch[2]);
  if (expYear < 100) expYear += 2000;
  if (expMonth < 1 || expMonth > 12) {
    throw new Error("Enter a valid expiry month (01–12).");
  }
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;
  if (expYear < currentYear || (expYear === currentYear && expMonth < currentMonth)) {
    throw new Error("This card has expired.");
  }

  const cvcDigits = String(cvc || "").replace(/\D/g, "");
  if (cvcDigits.length < 3 || cvcDigits.length > 4) {
    throw new Error("Enter a valid 3 or 4-digit CVC security code.");
  }

  return {
    last4: digits.slice(-4),
    brand: detectCardBrand(digits),
    expMonth,
    expYear,
  };
}

function getMpesaBaseUrl() {
  return process.env.MPESA_ENV === "production"
    ? "https://api.safaricom.co.ke"
    : "https://sandbox.safaricom.co.ke";
}

let cachedMpesaToken = { token: "", expiresAt: 0, cacheKey: "" };

async function getMpesaAccessToken() {
  const key = process.env.MPESA_CONSUMER_KEY;
  const secret = process.env.MPESA_CONSUMER_SECRET;
  const cacheKey = `${getMpesaBaseUrl()}:${key}`;
  if (
    cachedMpesaToken.token &&
    cachedMpesaToken.cacheKey === cacheKey &&
    Date.now() < cachedMpesaToken.expiresAt
  ) {
    return cachedMpesaToken.token;
  }

  const basic = Buffer.from(`${key}:${secret}`).toString("base64");
  const res = await fetch(
    `${getMpesaBaseUrl()}/oauth/v1/generate?grant_type=client_credentials`,
    {
      method: "GET",
      headers: { Authorization: `Basic ${basic}` },
      cache: "no-store",
    }
  );
  const data = await res.json();
  if (!res.ok || !data?.access_token) {
    throw new Error(
      data?.errorMessage || "Failed to obtain Safaricom Daraja access token."
    );
  }
  const expiresInSec = Math.max(60, Number(data.expires_in) || 3599);
  cachedMpesaToken = {
    token: data.access_token,
    cacheKey,
    expiresAt: Date.now() + (expiresInSec - 120) * 1000,
  };
  return data.access_token;
}

export async function initiateMpesaStkPush({
  amount,
  phone,
  reference,
  description,
  baseUrl,
}) {
  const normalizedPhone = normalizeKenyanPhone(phone);
  if (!/^254(7|1)\d{8}$/.test(normalizedPhone)) {
    throw new Error(
      "Enter a valid Kenyan M-Pesa phone number (e.g. 0712345678 or +254712345678)."
    );
  }

  const shortcode = process.env.MPESA_SHORTCODE;
  const passkey = process.env.MPESA_PASSKEY;
  const timestamp = formatMpesaTimestamp();
  const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString(
    "base64"
  );
  const token = await getMpesaAccessToken();

  const callbackToken = process.env.MPESA_CALLBACK_SECRET
    ? `?token=${encodeURIComponent(process.env.MPESA_CALLBACK_SECRET)}`
    : "";
  const callbackUrl = `${baseUrl}/api/payments/webhook/mpesa${callbackToken}`;

  const payload = {
    BusinessShortCode: shortcode,
    Password: password,
    Timestamp: timestamp,
    TransactionType: "CustomerPayBillOnline",
    Amount: Math.max(1, Math.round(Number(amount) || 1)),
    PartyA: normalizedPhone,
    PartyB: shortcode,
    PhoneNumber: normalizedPhone,
    CallBackURL: callbackUrl,
    AccountReference: String(reference || "TavaniHomes").slice(0, 12),
    TransactionDesc: String(description || "TavaniHomes Stay").slice(0, 13),
  };

  const res = await fetch(
    `${getMpesaBaseUrl()}/mpesa/stkpush/v1/processrequest`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    }
  );
  const data = await res.json();
  if (!res.ok || data?.ResponseCode !== "0") {
    const rawMsg =
      data?.errorMessage ||
      data?.ResponseDescription ||
      "M-Pesa STK Push request was rejected by Safaricom.";
    if (
      data?.errorCode === "404.001.03" ||
      String(rawMsg).toLowerCase().includes("invalid access token")
    ) {
      throw new Error(
        "Safaricom Daraja rejected the token (404.001.03: Invalid Access Token). Enable 'Lipa Na M-Pesa Sandbox' on your Daraja app."
      );
    }
    throw new Error(rawMsg);
  }

  return {
    checkoutRequestId: data.CheckoutRequestID,
    merchantRequestId: data.MerchantRequestID,
    customerMessage:
      data.CustomerMessage ||
      "Enter your M-Pesa PIN on your phone to complete payment.",
    callbackUrl,
  };
}

export async function queryMpesaStkStatus(checkoutRequestId) {
  if (!isMpesaConfigured() || !checkoutRequestId) return null;
  const shortcode = process.env.MPESA_SHORTCODE;
  const passkey = process.env.MPESA_PASSKEY;
  const timestamp = formatMpesaTimestamp();
  const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString(
    "base64"
  );
  const token = await getMpesaAccessToken();

  const res = await fetch(
    `${getMpesaBaseUrl()}/mpesa/stkpushquery/v1/query`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        BusinessShortCode: shortcode,
        Password: password,
        Timestamp: timestamp,
        CheckoutRequestID: checkoutRequestId,
      }),
    }
  );
  const data = await res.json();
  const combinedDesc = `${data?.errorMessage || ""} ${
    data?.ResultDesc || ""
  }`.toLowerCase();

  if (
    data?.errorCode === "500.001.1001" ||
    combinedDesc.includes("under processing") ||
    combinedDesc.includes("being processed") ||
    combinedDesc.includes("in progress")
  ) {
    return { state: "pending" };
  }

  if (data?.ResultCode === "0" || data?.ResultCode === 0) {
    return {
      state: "confirmed",
      externalTransactionId: data.MpesaReceiptNumber || checkoutRequestId,
      message: data.ResultDesc || "M-Pesa payment confirmed.",
    };
  }
  if (
    data?.ResultCode !== undefined &&
    data?.ResultCode !== null &&
    String(data.ResultCode) !== "0"
  ) {
    return {
      state: "failed",
      message: data.ResultDesc || "M-Pesa transaction was cancelled or failed.",
    };
  }
  return { state: "pending" };
}

export async function initiateCardPayment({
  amountUsd,
  amountKes,
  paymentId,
  bookingId,
  reference,
  customerEmail,
  roomName,
  baseUrl,
  cardNumber,
  expiry,
  cvc,
}) {
  if (process.env.STRIPE_SECRET_KEY) {
    const params = new URLSearchParams();
    params.set("mode", "payment");
    params.set("success_url", `${baseUrl}/bookings?payment=success&ref=${encodeURIComponent(reference)}`);
    params.set("cancel_url", `${baseUrl}/bookings?payment=cancelled&ref=${encodeURIComponent(reference)}`);
    if (customerEmail) params.set("customer_email", customerEmail);
    params.set("client_reference_id", String(reference));
    params.set("metadata[paymentId]", String(paymentId || ""));
    params.set("metadata[bookingId]", String(bookingId || ""));
    params.set("metadata[reference]", String(reference || ""));
    params.set("line_items[0][quantity]", "1");
    params.set("line_items[0][price_data][currency]", "usd");
    params.set("line_items[0][price_data][unit_amount]", String(Math.max(50, Math.round(Number(amountUsd) * 100))));
    params.set("line_items[0][price_data][product_data][name]", `TavaniHomes · ${roomName || "Stay"}`);

    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: params.toString(),
    });
    const session = await res.json();
    if (!res.ok || !session?.url) {
      throw new Error(session?.error?.message || "Stripe checkout could not be started.");
    }
    return {
      gatewayMode: "live",
      provider: "stripe",
      checkoutRequestId: session.id,
      checkoutUrl: session.url,
      last4: "",
      brand: "Card",
      customerMessage: "Redirecting to Stripe secure card checkout.",
    };
  }

  if (process.env.PAYSTACK_SECRET_KEY) {
    const res = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: customerEmail || "guest@tavanihomes.com",
        amount: Math.max(100, Math.round(Number(amountKes || amountUsd * 129) * 100)),
        currency: "KES",
        reference: `${reference}-${Date.now().toString().slice(-4)}`,
        callback_url: `${baseUrl}/bookings?payment=success&ref=${encodeURIComponent(reference)}`,
        metadata: {
          paymentId: String(paymentId || ""),
          bookingId: String(bookingId || ""),
          reference: String(reference || ""),
        },
      }),
    });
    const data = await res.json();
    if (!res.ok || !data?.status || !data?.data?.authorization_url) {
      throw new Error(data?.message || "Paystack card checkout could not be started.");
    }
    return {
      gatewayMode: "live",
      provider: "paystack",
      checkoutRequestId: data.data.reference,
      checkoutUrl: data.data.authorization_url,
      last4: "",
      brand: "Card",
      customerMessage: "Redirecting to Paystack secure card checkout.",
    };
  }

  const cardInfo = validateCardInput({ cardNumber, expiry, cvc });
  return {
    gatewayMode: "test_card",
    provider: "card_sandbox",
    checkoutRequestId: `TH-CARD-${Date.now()}`,
    checkoutUrl: "",
    last4: cardInfo.last4,
    brand: cardInfo.brand,
    customerMessage: `${cardInfo.brand} ending in ••••${cardInfo.last4} verified in card test mode. Host verification unlocks your check-in keybox.`,
  };
}

export async function applyPaymentSettlement({
  paymentId,
  bookingId,
  checkoutRequestId,
  reference,
  status,
  externalTransactionId = "",
  failureReason = "",
  providerLabel = "Verified Gateway",
  autoApprove = true,
}) {
  const nowIso = new Date().toISOString();
  const isPaid = status === "paid";
  const updatePaymentFields = {
    status,
    gatewayStatus: isPaid ? "confirmed" : status === "failed" ? "failed" : "manual_pending",
    lastWebhookAt: nowIso,
    ...(externalTransactionId ? { externalTransactionId } : {}),
    ...(isPaid ? { failureReason: "" } : failureReason ? { failureReason } : {}),
    ...(isPaid && autoApprove
      ? {
          hostApproved: true,
          approvedBy: `Verified via ${providerLabel}`,
          approvedAt: nowIso,
        }
      : {}),
  };

  const connected = await connectDB();

  if (!connected) {
    const store = getStore();
    let updatedPayment = null;
    store.payments = store.payments.map((p) => {
      const match =
        (paymentId && p._id === paymentId) ||
        (bookingId && p.bookingId === bookingId) ||
        (checkoutRequestId && p.checkoutRequestId === checkoutRequestId) ||
        (reference && p.reference === reference);
      if (match && !updatedPayment) {
        updatedPayment = { ...p, ...updatePaymentFields };
        return updatedPayment;
      }
      return p;
    });

    const targetBookingId = updatedPayment?.bookingId || bookingId;
    let updatedBooking = null;
    if (targetBookingId) {
      store.bookings = store.bookings.map((b) => {
        if (b._id === targetBookingId) {
          updatedBooking = {
            ...b,
            paymentStatus: status,
            ...(isPaid && autoApprove
              ? {
                  hostApproved: true,
                  approvedBy: `Verified via ${providerLabel}`,
                  approvedAt: nowIso,
                }
              : {}),
          };
          return updatedBooking;
        }
        return b;
      });
    }

    return { payment: updatedPayment, booking: updatedBooking };
  }

  const orConditions = [];
  if (paymentId) orConditions.push({ _id: String(paymentId) });
  if (bookingId) orConditions.push({ bookingId: String(bookingId) });
  if (checkoutRequestId) orConditions.push({ checkoutRequestId: String(checkoutRequestId) });
  if (reference) orConditions.push({ reference: String(reference) });

  if (orConditions.length === 0) return { payment: null, booking: null };

  const updatedPayment = await Payment.findOneAndUpdate(
    orConditions.length === 1 ? orConditions[0] : { $or: orConditions },
    updatePaymentFields,
    { new: true }
  );

  let updatedBooking = null;
  if (updatedPayment?.bookingId) {
    updatedBooking = await Booking.findByIdAndUpdate(
      updatedPayment.bookingId,
      {
        paymentStatus: status,
        ...(isPaid && autoApprove
          ? {
              hostApproved: true,
              approvedBy: `Verified via ${providerLabel}`,
              approvedAt: nowIso,
            }
          : {}),
      },
      { new: true }
    );
  }

  return { payment: updatedPayment, booking: updatedBooking };
}
