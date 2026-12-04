/** @format */
"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Clock,
  CreditCard,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  RefreshCw,
  Smartphone,
  Trash2,
  Wifi,
  X,
} from "lucide-react";
import { getAuthHeaders, useAuthUser } from "@/app/lib/authClient";
import { useCurrency } from "@/app/lib/currencyClient";
import Avatar from "@/app/Components/Avatar";

function formatMethodLabel(method) {
  switch (method) {
    case "mpesa":
      return "M-Pesa";
    case "card":
      return "Card";
    default:
      return method ? String(method) : "Card";
  }
}

export default function ClientBookingsPage() {
  const { user, isAuthenticated, hydrated } = useAuthUser();
  const { formatPrice, usdToKesRate } = useCurrency();
  const [bookings, setBookings] = useState([]);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState({ type: "", text: "" });
  const [payTarget, setPayTarget] = useState(null);
  const [payMethod, setPayMethod] = useState("mpesa");
  const [payDetail, setPayDetail] = useState("");
  const [cardExpiry, setCardExpiry] = useState("");
  const [cardCvc, setCardCvc] = useState("");
  const [cardGatewayConfigured, setCardGatewayConfigured] = useState(false);
  const [paying, setPaying] = useState(false);
  const [awaitingSettlement, setAwaitingSettlement] = useState(null);
  const [checkingLive, setCheckingLive] = useState(false);

  const loadBookings = useCallback(
    async (silent = false) => {
      try {
        if (!silent) setLoading(true);
        const emailParam = user?.email
          ? `?guestEmail=${encodeURIComponent(user.email)}&includeAccess=true`
          : "?includeAccess=true";
        const payParam = user?.email
          ? `?guestEmail=${encodeURIComponent(user.email)}`
          : "";
        const authHeaders = getAuthHeaders();
        const [bkRes, payRes, gwRes] = await Promise.all([
          fetch(`/api/bookings${emailParam}`, { headers: authHeaders }),
          fetch(`/api/payments${payParam}`, { headers: authHeaders }),
          fetch("/api/payments/status?gateways=true"),
        ]);
        const [bkData, payData, gwData] = await Promise.all([
          bkRes.ok ? bkRes.json() : [],
          payRes.ok ? payRes.json() : [],
          gwRes.ok ? gwRes.json() : null,
        ]);
        const filtered = (Array.isArray(bkData) ? bkData : []).filter(
          (b) => !b.isBlocked
        );
        setBookings(filtered);
        setPayments(Array.isArray(payData) ? payData : []);
        setCardGatewayConfigured(Boolean(gwData?.gateways?.card?.configured));
      } catch (err) {
        console.error("Failed loading bookings:", err);
        if (!silent) {
          setMessage({ type: "error", text: "Unable to load your bookings." });
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [user?.email]
  );

  useEffect(() => {
    if (hydrated && isAuthenticated) {
      loadBookings();
    } else if (hydrated) {
      setLoading(false);
    }
  }, [hydrated, isAuthenticated, loadBookings]);

  const hasPendingOrUnapproved = bookings.some((bk) => {
    const payment = payments.find((p) => p.bookingId === bk._id);
    const payStatus = payment?.status || bk.paymentStatus || "paid";
    const isApproved = Boolean(bk.hostApproved || payment?.hostApproved);
    return payStatus === "pending" || (payStatus === "paid" && !isApproved);
  });

  useEffect(() => {
    if (!hydrated || !isAuthenticated || !hasPendingOrUnapproved) return;
    const timer = setInterval(() => loadBookings(true), 5000);
    return () => clearInterval(timer);
  }, [hydrated, isAuthenticated, hasPendingOrUnapproved, loadBookings]);

  useEffect(() => {
    if (!awaitingSettlement?.paymentId) return;
    const es = new EventSource(
      `/api/payments/stream?paymentId=${encodeURIComponent(
        awaitingSettlement.paymentId
      )}`
    );

    const handleStatusEvent = (evt) => {
      try {
        const payload = JSON.parse(evt.data);
        if (payload?.status === "paid") {
          setMessage({
            type: "success",
            text: `Real-time payment confirmed for ${awaitingSettlement.roomName}! Check-in keybox & Wi-Fi details are unlocked below.`,
          });
          setAwaitingSettlement(null);
          setPayTarget(null);
          loadBookings(true);
          es.close();
        } else if (payload?.status === "failed") {
          setMessage({
            type: "error",
            text:
              payload?.payment?.failureReason ||
              "Payment was declined or cancelled. You can retry anytime.",
          });
          setAwaitingSettlement(null);
          es.close();
        }
      } catch {
        // Ignore malformed SSE event
      }
    };

    es.addEventListener("status", handleStatusEvent);
    es.onerror = () => {
      es.close();
    };

    return () => {
      es.removeEventListener("status", handleStatusEvent);
      es.close();
    };
  }, [awaitingSettlement?.paymentId, awaitingSettlement?.roomName, loadBookings]);

  const handleCheckSettlementNow = async () => {
    if (!awaitingSettlement?.paymentId) return;
    setCheckingLive(true);
    try {
      const res = await fetch(
        `/api/payments/status?paymentId=${encodeURIComponent(
          awaitingSettlement.paymentId
        )}`
      );
      const data = await res.json();
      if (data?.payment?.status === "paid") {
        setMessage({
          type: "success",
          text: `Real-time payment confirmed for ${awaitingSettlement.roomName}! Keybox & Wi-Fi details are unlocked below.`,
        });
        setAwaitingSettlement(null);
        setPayTarget(null);
        await loadBookings(true);
      } else if (data?.payment?.status === "failed") {
        setMessage({
          type: "error",
          text:
            data.payment.failureReason ||
            "Payment failed or was cancelled. Please try again.",
        });
        setAwaitingSettlement(null);
      }
    } catch {
      // Keep waiting cleanly
    } finally {
      setCheckingLive(false);
    }
  };

  const handleCancel = async (id) => {
    try {
      const res = await fetch("/api/bookings", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({ id }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setMessage({ type: "success", text: data.msg });
        await loadBookings();
      } else {
        setMessage({ type: "error", text: data.msg || "Cancellation failed." });
      }
    } catch (err) {
      console.error("Cancel booking error:", err);
      setMessage({ type: "error", text: "Network error cancelling booking." });
    }
  };

  const handleCompletePayment = async (e) => {
    e.preventDefault();
    if (!payTarget) return;
    setPaying(true);
    try {
      const existingPayment = payments.find(
        (p) => p.bookingId === payTarget._id
      );

      if (payMethod === "mpesa") {
        const initRes = await fetch("/api/payments/initiate", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...getAuthHeaders(),
          },
          body: JSON.stringify({
            paymentId: existingPayment?._id,
            bookingId: payTarget._id,
            method: "mpesa",
            phoneNumber: payDetail.trim(),
          }),
        });
        const initData = await initRes.json();
        if (initRes.ok && initData.success) {
          setAwaitingSettlement({
            paymentId: initData.payment?._id || existingPayment?._id,
            bookingId: payTarget._id,
            roomName: payTarget.roomName,
            totalPrice: payTarget.totalPrice,
            chargedCurrency: initData.chargedCurrency || "KES",
            chargedAmount:
              initData.chargedAmount ||
              Math.max(
                1,
                Math.round(Number(payTarget.totalPrice || 0) * usdToKesRate)
              ),
            exchangeRate: initData.exchangeRate || usdToKesRate,
            reference:
              initData.payment?.reference ||
              existingPayment?.reference ||
              "Pending",
            method: "mpesa",
            gatewayMode: initData.gatewayMode,
            instructions: initData.instructions,
          });
          await loadBookings(true);
        } else {
          setMessage({
            type: "error",
            text: initData.msg || "Unable to start M-Pesa STK Push.",
          });
        }
        return;
      }

      const initRes = await fetch("/api/payments/initiate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getAuthHeaders(),
        },
        body: JSON.stringify({
          paymentId: existingPayment?._id,
          bookingId: payTarget._id,
          method: "card",
          cardNumber: payDetail.trim(),
          cardExpiry: cardExpiry.trim(),
          cardCvc: cardCvc.trim(),
        }),
      });
      const initData = await initRes.json();
      if (!initRes.ok || !initData.success) {
        setMessage({
          type: "error",
          text: initData.msg || "Unable to process card payment.",
        });
        return;
      }

      if (initData.checkoutUrl) {
        window.location.assign(initData.checkoutUrl);
        return;
      }

      setMessage({
        type: "success",
        text: `Card payment received for ${payTarget.roomName}. Once verified by the host, your keybox & Wi-Fi credentials will appear here.`,
      });
      setPayTarget(null);
      await loadBookings(true);
    } catch {
      setMessage({ type: "error", text: "Network error processing payment." });
    } finally {
      setPaying(false);
    }
  };

  const formatDate = (val) => {
    if (!val) return "—";
    return new Date(val).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  };

  const getPaymentForBooking = (bookingId) =>
    payments.find((p) => p.bookingId === bookingId);

  if (hydrated && !isAuthenticated) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-12 sm:px-6">
        <div className="rounded-2xl border border-sky-200 bg-white p-8 text-center shadow-sm sm:p-10">
          <Lock className="mx-auto h-8 w-8 text-sky-600" />
          <h1 className="mt-3 font-display text-2xl font-semibold text-slate-900">
            Sign in to view your bookings & check-in access
          </h1>
          <p className="mx-auto mt-2 max-w-md text-sm text-slate-600">
            Viewing available apartments is open to everyone, while personal
            reservations, receipts, keybox details, and Wi-Fi access require an
            account.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link
              href="/login?redirect=/bookings"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-700">
              Sign in
            </Link>
            <Link
              href="/register"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-sky-200 bg-white px-5 py-2.5 text-sm font-semibold text-sky-800 hover:bg-sky-50">
              Create free account
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-sky-700">
            Client Portal
          </p>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-slate-900">
            My Bookings & Stay Access
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Track upcoming dates, complete payment, and receive your verified
            house keybox & Wi-Fi details once host-approved.
          </p>
        </div>
        <Link
          href="/"
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-sky-700 self-start sm:self-auto whitespace-nowrap">
          Browse more stays
        </Link>
      </div>

      {message.text && (
        <div
          role="alert"
          className={`mb-5 flex items-center gap-2 rounded-xl border px-4 py-3 text-sm ${
            message.type === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}>
          {message.type === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-700" />
          )}
          <span>{message.text}</span>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div
              key={n}
              className="h-36 animate-pulse rounded-2xl border border-sky-100 bg-white"
            />
          ))}
        </div>
      ) : bookings.length === 0 ? (
        <div className="rounded-2xl border border-sky-200 bg-white p-10 text-center shadow-sm">
          <CalendarDays className="mx-auto h-8 w-8 text-sky-500" />
          <h2 className="mt-3 font-display text-xl font-semibold text-slate-900">
            No bookings for {user?.email || "this account"} yet
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-600">
            Explore available apartments and select free dates on the calendar to
            create your reservation.
          </p>
          <Link
            href="/"
            className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-700">
            Explore stays
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          {bookings.map((bk) => {
            const payment = getPaymentForBooking(bk._id);
            const payStatus = payment?.status || bk.paymentStatus || "paid";
            const isApproved = Boolean(bk.hostApproved || payment?.hostApproved);
            const access = bk.accessDetails;

            return (
              <article
                key={bk._id}
                className="flex flex-col justify-between rounded-2xl border border-sky-200/80 bg-white p-5 shadow-sm">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-medium text-sky-700">
                        {bk.apartmentName || "TavaniHomes Residence"}
                      </p>
                      <h2 className="text-lg font-semibold text-slate-900">
                        {bk.roomName}
                      </h2>
                    </div>
                    <div className="text-right">
                      <p className="text-base font-semibold text-slate-900 tabular-nums">
                        {formatPrice(bk.totalPrice || payment?.amount || 0)}
                      </p>
                      {payment?.chargedCurrency === "KES" &&
                        Number(payment?.chargedAmount) > 0 && (
                          <p className="text-[11px] font-medium text-slate-500 tabular-nums">
                            KSh {Number(payment.chargedAmount).toLocaleString()}
                          </p>
                        )}
                      <p
                        className={`text-xs font-semibold capitalize ${
                          payStatus === "paid" && isApproved
                            ? "text-emerald-700"
                            : payStatus === "paid"
                            ? "text-sky-700"
                            : payStatus === "refunded"
                            ? "text-rose-700"
                            : "text-amber-700"
                        }`}>
                        {payStatus === "paid" && isApproved
                          ? "Paid · Access Approved"
                          : payStatus === "paid"
                          ? "Paid · Awaiting Host Approval"
                          : payStatus === "refunded"
                          ? "Refunded"
                          : "Payment pending"}
                      </p>
                    </div>
                  </div>

                  {/* Verified Host Transparency */}
                  <div className="flex items-center gap-2.5 rounded-xl border border-sky-100 bg-sky-50/50 px-3 py-2">
                    <Avatar
                      src={bk.hostAvatar}
                      name={bk.hostName || "Stephen Saidimu"}
                      size="xs"
                    />
                    <div className="text-xs text-slate-600">
                      Host:{" "}
                      <span className="font-semibold text-slate-900">
                        {bk.hostName || "Stephen Saidimu"}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 tabular-nums">
                    <span>
                      {formatDate(bk.checkInDate)} – {formatDate(bk.checkOutDate)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {bk.nights || bk.bookedDates?.length || 1} nights
                    </span>
                    {payment?.reference && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{payment.reference}</span>
                      </>
                    )}
                    {(payment?.method || bk.paymentMethod) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          {formatMethodLabel(payment?.method || bk.paymentMethod)}
                        </span>
                      </>
                    )}
                    {payment?.externalTransactionId && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-emerald-700">
                          {payment.externalTransactionId}
                        </span>
                      </>
                    )}
                  </div>

                  {/* House Keybox + Check-in Instructions + Wi-Fi once approved */}
                  {payStatus === "paid" && isApproved && access ? (
                    <div className="space-y-2.5 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-900">
                          <KeyRound className="h-4 w-4 text-emerald-700" />
                          House Keybox & Check-in Instructions
                        </span>
                        <span className="rounded-md bg-white px-2 py-0.5 font-mono font-semibold text-emerald-800 border border-emerald-200">
                          Code: {access.keyboxCode}
                        </span>
                      </div>
                      <p className="leading-relaxed text-slate-700">
                        {access.keyboxInstructions}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-emerald-200/70 pt-2 text-slate-800">
                        <span className="inline-flex items-center gap-1.5">
                          <Wifi className="h-3.5 w-3.5 text-sky-700" />
                          <span>
                            Wi-Fi: <strong className="font-mono">{access.wifiName}</strong>
                          </span>
                        </span>
                        <span>
                          Password: <strong className="font-mono">{access.wifiPassword}</strong>
                        </span>
                      </div>
                    </div>
                  ) : payStatus === "paid" && !isApproved ? (
                    <div className="flex items-start gap-2.5 rounded-xl border border-sky-200 bg-sky-50/80 p-3.5 text-xs text-sky-900">
                      <Clock className="mt-0.5 h-4 w-4 shrink-0 text-sky-700" />
                      <div>
                        <p className="font-semibold">
                          Payment received — waiting for host verification
                        </p>
                        <p className="mt-0.5 text-slate-600">
                          As soon as the host verifies your payment in Studio,
                          your keybox code, entry instructions, and Wi-Fi
                          credentials will unlock here automatically.
                        </p>
                      </div>
                    </div>
                  ) : payStatus === "pending" ? (
                    <div className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-900">
                      <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                      <p>
                        Complete payment below so the host can verify and release
                        your keybox details and Wi-Fi password.
                      </p>
                    </div>
                  ) : null}
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-sky-100 pt-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <Link
                      href="/messages"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-sky-700 hover:underline underline-offset-4">
                      <MessageSquare className="h-3.5 w-3.5" />
                      <span>Message host</span>
                    </Link>
                    {payStatus === "pending" && (
                      <button
                        type="button"
                        onClick={() => {
                          setPayTarget(bk);
                          setAwaitingSettlement(null);
                          const currentMethod =
                            payment?.method === "card" ? "card" : "mpesa";
                          setPayMethod(currentMethod);
                          setPayDetail(
                            currentMethod === "mpesa"
                              ? payment?.payerPhone || ""
                              : ""
                          );
                          setCardExpiry("");
                          setCardCvc("");
                        }}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700">
                        <CreditCard className="h-3.5 w-3.5" />
                        <span>Pay now</span>
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCancel(bk._id)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50">
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Cancel</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Payment Settlement Modal */}
      {payTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-sky-200 bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-sky-700">
                  Settle Booking Invoice
                </p>
                <h3 className="font-display text-xl font-semibold text-slate-900">
                  {payTarget.roomName} · {formatPrice(payTarget.totalPrice)}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPayTarget(null);
                  setAwaitingSettlement(null);
                }}
                aria-label="Close payment modal"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-sky-200 text-slate-600">
                <X className="h-4 w-4" />
              </button>
            </div>

            {awaitingSettlement ? (
              <div className="space-y-4">
                <div className="flex items-start gap-3 rounded-xl border border-sky-200 bg-sky-50/70 p-4">
                  {awaitingSettlement.gatewayMode === "live" ? (
                    <Loader2 className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-sky-700" />
                  ) : (
                    <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
                  )}
                  <div className="space-y-1 text-xs">
                    <p className="font-semibold text-slate-900">
                      {formatMethodLabel(awaitingSettlement.method)} ·{" "}
                      <span className="font-mono">
                        {awaitingSettlement.reference}
                      </span>
                    </p>
                    <p className="text-slate-700">
                      {awaitingSettlement.instructions}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPayTarget(null);
                      setAwaitingSettlement(null);
                    }}
                    className="min-h-[42px] rounded-xl border border-sky-200 px-4 py-2 text-xs font-semibold text-slate-700">
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={handleCheckSettlementNow}
                    disabled={checkingLive}
                    className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-700 disabled:opacity-60">
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${
                        checkingLive ? "animate-spin" : ""
                      }`}
                    />
                    <span>
                      {checkingLive ? "Checking..." : "Check status now"}
                    </span>
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleCompletePayment} className="space-y-4">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPayMethod("mpesa");
                      setPayDetail("");
                    }}
                    className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold ${
                      payMethod === "mpesa"
                        ? "border-sky-600 bg-sky-50 text-sky-800"
                        : "border-sky-200 text-slate-700"
                    }`}>
                    <Smartphone className="h-4 w-4" />
                    <span>M-Pesa</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPayMethod("card");
                      setPayDetail("");
                    }}
                    className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold ${
                      payMethod === "card"
                        ? "border-sky-600 bg-sky-50 text-sky-800"
                        : "border-sky-200 text-slate-700"
                    }`}>
                    <CreditCard className="h-4 w-4" />
                    <span>Card</span>
                  </button>
                </div>

                {payMethod === "mpesa" ? (
                  <>
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-slate-700">
                        M-Pesa mobile number
                      </label>
                      <input
                        type="tel"
                        value={payDetail}
                        onChange={(e) => setPayDetail(e.target.value)}
                        placeholder="+254 712 345 678"
                        className="min-h-[42px] w-full rounded-xl border border-sky-200 px-3 py-2 text-sm text-slate-900"
                        required
                      />
                    </div>
                    <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs text-sky-900">
                      <span className="font-semibold">Charged in KES:</span>{" "}
                      <span className="font-semibold tabular-nums">
                        KSh{" "}
                        {Math.max(
                          1,
                          Math.round(
                            Number(payTarget.totalPrice || 0) * usdToKesRate
                          )
                        ).toLocaleString()}
                      </span>{" "}
                      <span className="text-slate-600 tabular-nums">
                        (${payTarget.totalPrice} USD · 1 USD = {usdToKesRate}{" "}
                        KES)
                      </span>
                    </div>
                  </>
                ) : cardGatewayConfigured ? (
                  <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-3 text-xs text-slate-700">
                    You will be redirected to our secure card checkout to
                    complete payment for{" "}
                    <strong className="text-slate-900">
                      {formatPrice(payTarget.totalPrice)}
                    </strong>
                    .
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <label className="block text-xs font-semibold text-slate-700">
                          Card number
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setPayDetail("4242 4242 4242 4242");
                            setCardExpiry("12/28");
                            setCardCvc("424");
                          }}
                          className="text-[11px] font-semibold text-sky-700 hover:underline">
                          Use Visa test card
                        </button>
                      </div>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={payDetail}
                        onChange={(e) => setPayDetail(e.target.value)}
                        placeholder="4242 4242 4242 4242"
                        className="min-h-[42px] w-full rounded-xl border border-sky-200 px-3 py-2 font-mono text-sm text-slate-900"
                        required
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label className="block text-xs font-semibold text-slate-700">
                          Expiry (MM/YY)
                        </label>
                        <input
                          type="text"
                          value={cardExpiry}
                          onChange={(e) => setCardExpiry(e.target.value)}
                          placeholder="12/28"
                          maxLength={7}
                          className="min-h-[42px] w-full rounded-xl border border-sky-200 px-3 py-2 font-mono text-sm text-slate-900"
                          required
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-semibold text-slate-700">
                          CVC
                        </label>
                        <input
                          type="password"
                          inputMode="numeric"
                          value={cardCvc}
                          onChange={(e) => setCardCvc(e.target.value)}
                          placeholder="424"
                          maxLength={4}
                          className="min-h-[42px] w-full rounded-xl border border-sky-200 px-3 py-2 font-mono text-sm text-slate-900"
                          required
                        />
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Sandbox card mode active (only last 4 digits are saved).
                    </p>
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPayTarget(null);
                      setAwaitingSettlement(null);
                    }}
                    className="min-h-[42px] rounded-xl border border-sky-200 px-4 py-2 text-sm font-semibold text-slate-700">
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={paying}
                    className="min-h-[42px] rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-60">
                    {paying
                      ? "Processing..."
                      : payMethod === "mpesa"
                      ? `Send Push · KSh ${Math.max(
                          1,
                          Math.round(
                            Number(payTarget.totalPrice || 0) * usdToKesRate
                          )
                        ).toLocaleString()}`
                      : cardGatewayConfigured
                      ? "Continue to Card Checkout"
                      : `Pay ${formatPrice(payTarget.totalPrice)}`}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
